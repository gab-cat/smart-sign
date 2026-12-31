// Draws scanned pages for the page view. pdf.js decodes a scan's picture in JavaScript and then spends about
// 70 ms of the window's time painting it, page after page; Quartz draws the whole page in about 50 ms on a
// background thread. Only pages that hold one big picture and no annotations are drawn here (scans, photos),
// so form fields, links and comments keep pdf.js's drawing, and text pages, which pdf.js draws quickly, too.
//
//   POST sign-page://open/<id>                 the PDF's bytes; answers {"pages": [indexes drawn here], "bare": [those
//                                              of them with no line or shape drawn on top of the picture]}
//   GET  sign-page://draw/<id>/<index>?w=&h=&s=   that page as a JPEG, w × h pixels at s pixels per point
//   GET  sign-page://close/<id>                forgets the document
//
// Nothing here touches the network: the scheme exists only inside this app's web view.

import Cocoa
import ImageIO
import UniformTypeIdentifiers
import WebKit

final class PageDrawer: NSObject, WKURLSchemeHandler {
    static let scheme = "sign-page"
    /// A picture this big (about a letter page scanned at 150 dpi) makes a page worth drawing here.
    static let minPixels = 1_500_000
    /// Documents kept at once. Each holds its PDF's bytes, so older ones go; the page then asks pdf.js.
    static let keep = 3
    /// Drawings past this many pixels are refused, like the page's own canvas limit.
    static let maxPixels = 16_000_000

    private let queue = DispatchQueue(label: "smart-sign.pages", qos: .userInitiated)
    /// Open documents, oldest first. Used on `queue` only.
    private var docs: [(id: String, doc: CGPDFDocument)] = []
    /// Requests the page has cancelled. A cancelled task must not be answered. Main thread only.
    private var stopped = Set<ObjectIdentifier>()

    func webView(_ webView: WKWebView, start task: WKURLSchemeTask) {
        guard let url = task.request.url else { return answer(task, status: 400) }
        let parts = url.pathComponents.filter { $0 != "/" }
        switch (url.host, parts.count) {
        case ("open", 1):
            guard let body = task.request.httpBody ?? Self.read(task.request.httpBodyStream) else { return answer(task, status: 400) }
            queue.async { [self] in
                let (pages, bare) = open(parts[0], body)
                let json = (try? JSONSerialization.data(withJSONObject: ["pages": pages, "bare": bare])) ?? Data("{}".utf8)
                DispatchQueue.main.async { self.answer(task, data: json, type: "application/json") }
            }
        case ("draw", 2):
            let query = URLComponents(url: url, resolvingAgainstBaseURL: false)?.queryItems ?? []
            let value = { (name: String) in query.first { $0.name == name }?.value.flatMap(Double.init) ?? 0 }
            let (w, h, scale) = (Int(value("w")), Int(value("h")), value("s"))
            guard let index = Int(parts[1]), w > 0, h > 0, w * h <= Self.maxPixels, scale > 0 else { return answer(task, status: 400) }
            queue.async { [self] in
                // Cancelled while it waited its turn: skip the drawing.
                let gone = DispatchQueue.main.sync { stopped.contains(ObjectIdentifier(task)) }
                let jpeg = gone ? nil : draw(parts[0], index, w, h, scale)
                DispatchQueue.main.async {
                    if let jpeg { self.answer(task, data: jpeg, type: "image/jpeg") } else { self.answer(task, status: 404) }
                }
            }
        case ("close", 1):
            queue.async { [self] in docs.removeAll { $0.id == parts[0] } }
            answer(task, data: Data("{}".utf8), type: "application/json")
        default:
            answer(task, status: 400)
        }
    }

    func webView(_ webView: WKWebView, stop task: WKURLSchemeTask) {
        stopped.insert(ObjectIdentifier(task))
    }

    // MARK: Documents

    /// Keeps the document and returns the pages worth drawing here, or none when Quartz can't read it, and which of
    /// them are bare.
    private func open(_ id: String, _ data: Data) -> (pages: [Int], bare: [Int]) {
        docs.removeAll { $0.id == id }
        guard let provider = CGDataProvider(data: data as CFData), let doc = CGPDFDocument(provider), doc.isUnlocked else { return ([], []) }
        let pages = (0..<doc.numberOfPages).filter { i in doc.page(at: i + 1).map(Self.isScan) ?? false }
        guard !pages.isEmpty else { return ([], []) }
        docs.append((id, doc))
        if docs.count > Self.keep { docs.removeFirst(docs.count - Self.keep) }
        return (pages, pages.filter { i in doc.page(at: i + 1).map(Self.isBare) ?? false })
    }

    /// A page with a big picture on it and no annotations (no form fields, links or comments).
    private static func isScan(_ page: CGPDFPage) -> Bool {
        guard let dict = page.dictionary else { return false }
        var annots: CGPDFArrayRef?
        if CGPDFDictionaryGetArray(dict, "Annots", &annots), let annots, CGPDFArrayGetCount(annots) > 0 { return false }
        var resources: CGPDFDictionaryRef?, objects: CGPDFDictionaryRef?
        guard CGPDFDictionaryGetDictionary(dict, "Resources", &resources), let resources,
              CGPDFDictionaryGetDictionary(resources, "XObject", &objects), let objects else { return false }
        var big = false
        CGPDFDictionaryApplyBlock(objects, { _, value, _ in
            var stream: CGPDFStreamRef?
            guard CGPDFObjectGetValue(value, .stream, &stream), let stream, let info = CGPDFStreamGetDictionary(stream) else { return true }
            var subtype: UnsafePointer<CChar>?
            var w: CGPDFInteger = 0, h: CGPDFInteger = 0
            if CGPDFDictionaryGetName(info, "Subtype", &subtype), let subtype, String(cString: subtype) == "Image",
               CGPDFDictionaryGetInteger(info, "Width", &w), CGPDFDictionaryGetInteger(info, "Height", &h), w * h >= minPixels {
                big = true
                return false
            }
            return true
        }, nil)
        return big
    }

    /// A page that paints no line or shape: only pictures and text. The page looks for lines to write on in a page's
    /// drawing, and reading that drawing unpacks the whole scan, so it skips pages known to have none. A drawing
    /// inside the page could hold a line, and so could one that can't be read to the end: those don't count as bare.
    private static func isBare(_ page: CGPDFPage) -> Bool {
        guard let table = CGPDFOperatorTableCreate() else { return false }
        defer { CGPDFOperatorTableRelease(table) }
        for paint in ["S", "s", "f", "F", "f*", "B", "B*", "b", "b*"] {
            CGPDFOperatorTableSetCallback(table, paint) { _, found in found?.assumingMemoryBound(to: Bool.self).pointee = true }
        }
        CGPDFOperatorTableSetCallback(table, "Do") { scanner, found in
            var name: UnsafePointer<CChar>?, stream: CGPDFStreamRef?, subtype: UnsafePointer<CChar>?
            if CGPDFScannerPopName(scanner, &name), let name,
               let object = CGPDFContentStreamGetResource(CGPDFScannerGetContentStream(scanner), "XObject", name),
               CGPDFObjectGetValue(object, .stream, &stream), let stream, let info = CGPDFStreamGetDictionary(stream),
               CGPDFDictionaryGetName(info, "Subtype", &subtype), let subtype, String(cString: subtype) == "Image" { return }
            found?.assumingMemoryBound(to: Bool.self).pointee = true
        }
        let content = CGPDFContentStreamCreateWithPage(page)
        defer { CGPDFContentStreamRelease(content) }
        var found = false
        let read = withUnsafeMutablePointer(to: &found) { found in
            let scanner = CGPDFScannerCreate(content, table, found)
            defer { CGPDFScannerRelease(scanner) }
            return CGPDFScannerScan(scanner)
        }
        return read && !found
    }

    // MARK: Drawing

    /// The page drawn the way pdf.js lays it out: its crop box, turned by its rotation, `scale` pixels per point, from
    /// the top-left corner of a w × h canvas. pdf.js rounds the canvas down and lets the last part of a pixel fall off
    /// the right and bottom, so the drawing is pinned to the top left the same way, and pages line up to the pixel.
    private func draw(_ id: String, _ index: Int, _ w: Int, _ h: Int, _ scale: Double) -> Data? {
        guard let doc = docs.first(where: { $0.id == id })?.doc, let page = doc.page(at: index + 1),
              let space = CGColorSpace(name: CGColorSpace.sRGB),
              let ctx = CGContext(data: nil, width: w, height: h, bitsPerComponent: 8, bytesPerRow: 0, space: space,
                                  bitmapInfo: CGImageAlphaInfo.noneSkipLast.rawValue)
        else { return nil }
        let box = page.getBoxRect(.cropBox)
        let turned = page.rotationAngle % 180 != 0
        let size = turned ? CGSize(width: box.height, height: box.width) : box.size
        ctx.setFillColor(.white)
        ctx.fill(CGRect(x: 0, y: 0, width: w, height: h))
        ctx.interpolationQuality = .high
        // Quartz counts from the bottom left, so the top edge goes at the top of the canvas.
        ctx.translateBy(x: 0, y: CGFloat(h) - size.height * scale)
        ctx.scaleBy(x: scale, y: scale)
        // At the page's own size, Quartz's transform only places and turns it.
        ctx.concatenate(page.getDrawingTransform(.cropBox, rect: CGRect(origin: .zero, size: size), rotate: 0, preserveAspectRatio: true))
        ctx.clip(to: box)
        ctx.drawPDFPage(page)
        guard let image = ctx.makeImage() else { return nil }
        let out = NSMutableData()
        guard let dest = CGImageDestinationCreateWithData(out, UTType.jpeg.identifier as CFString, 1, nil) else { return nil }
        CGImageDestinationAddImage(dest, image, [kCGImageDestinationLossyCompressionQuality: 0.92] as CFDictionary)
        return CGImageDestinationFinalize(dest) ? out as Data : nil
    }

    // MARK: Answers

    private func answer(_ task: WKURLSchemeTask, status: Int = 200, data: Data = Data(), type: String = "text/plain") {
        if stopped.remove(ObjectIdentifier(task)) != nil { return }
        guard let url = task.request.url,
              let response = HTTPURLResponse(url: url, statusCode: status, httpVersion: "HTTP/1.1", headerFields: [
                  "Content-Type": type, "Content-Length": String(data.count),
                  "Access-Control-Allow-Origin": "*", "Cache-Control": "no-store",
              ])
        else { return }
        task.didReceive(response)
        task.didReceive(data)
        task.didFinish()
    }

    private static func read(_ stream: InputStream?) -> Data? {
        guard let stream else { return nil }
        stream.open()
        defer { stream.close() }
        var data = Data()
        var buffer = [UInt8](repeating: 0, count: 1 << 16)
        while stream.hasBytesAvailable {
            let n = stream.read(&buffer, maxLength: buffer.count)
            if n <= 0 { break }
            data.append(buffer, count: n)
        }
        return data.isEmpty ? nil : data
    }
}

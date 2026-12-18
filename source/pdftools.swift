// PDF tools that need macOS itself: compressing images inside a PDF, and turning images and
// text documents into PDFs. Everything runs on this Mac; nothing is sent anywhere.

import Cocoa
import ImageIO
import PDFKit
import Quartz
import UniformTypeIdentifiers

enum PDFTools {
    // MARK: Compress

    struct Level {
        let dpi: Int, quality: Double, maxPixels: Int
    }

    static let levels: [String: Level] = [
        "small": Level(dpi: 100, quality: 0.5, maxPixels: 1600),
        "balanced": Level(dpi: 150, quality: 0.7, maxPixels: 2400),
        "high": Level(dpi: 220, quality: 0.85, maxPixels: 3600),
    ]

    /// Re-encodes the images in a PDF as JPEG at the level's resolution. Text and drawings stay
    /// as they are. Returns the original when the result would not be smaller.
    static func compress(_ data: Data, level name: String) throws -> Data {
        guard let level = levels[name] else { throw ToolError("Unknown setting.") }
        let tmp = FileManager.default.temporaryDirectory.appendingPathComponent("SmartSign-\(UUID().uuidString)", isDirectory: true)
        try FileManager.default.createDirectory(at: tmp, withIntermediateDirectories: true)
        defer { try? FileManager.default.removeItem(at: tmp) }

        // A Quartz filter like the system's "Reduce File Size", with this level's numbers.
        let settings: [String: Any] = [
            "Domains": ["Applications": true, "Printing": true],
            "FilterData": [
                "ColorSettings": [
                    "ImageSettings": [
                        "Compression Quality": level.quality,
                        "ImageCompression": "ImageJPEGCompress",
                        "ImageScaleSettings": [
                            "ImageResolution": level.dpi,
                            "ImageScaleInterpolate": true,
                            "ImageSizeMax": level.maxPixels,
                            "ImageSizeMin": 0,
                        ],
                    ],
                ],
            ],
            "FilterType": 1,
            "Name": "Smart Sign \(name)",
        ]
        let filterURL = tmp.appendingPathComponent("compress.qfilter")
        try PropertyListSerialization.data(fromPropertyList: settings, format: .xml, options: 0).write(to: filterURL)
        guard let filter = QuartzFilter(url: filterURL) else { throw ToolError("The compression filter could not be made.") }
        guard let doc = PDFDocument(data: data) else { throw ToolError("This PDF could not be read.") }
        if doc.isLocked { throw ToolError("This PDF is locked with a password.") }

        let out = tmp.appendingPathComponent("out.pdf")
        let ok = doc.write(to: out, withOptions: [PDFDocumentWriteOption(rawValue: "QuartzFilter"): filter])
        guard ok, let result = try? Data(contentsOf: out), PDFDocument(data: result)?.pageCount == doc.pageCount else {
            throw ToolError("The smaller copy could not be written.")
        }
        return result.count < data.count ? result : data
    }

    // MARK: Convert

    /// The file panel's types for Convert, from the page's list of extensions (lib/tools.ts), which is also what
    /// the app says Convert takes.
    static func convertTypes(_ extensions: [String]) -> [UTType] {
        let types = extensions.compactMap { UTType(filenameExtension: $0) }
        return types.isEmpty ? [.image, .rtf, .plainText] : types
    }

    /// Converts the files and answers with {files: [{data, name, path}], failed: [names]}. Word, RTF and text
    /// documents are laid out by AppKit's text system, which must run on the main thread; images are decoded,
    /// and every result encoded, on another thread so the app keeps drawing.
    static func convert(_ urls: [URL], done: @escaping ([String: Any]) -> Void) {
        var made = [Int: Data]()
        for (i, url) in urls.enumerated() where !isImage(url) {
            made[i] = try? convert(url)
        }
        DispatchQueue.global(qos: .userInitiated).async {
            var files: [[String: Any]] = []
            var failed: [String] = []
            for (i, url) in urls.enumerated() {
                if let pdf = made[i] ?? (isImage(url) ? try? convert(url) : nil) {
                    let name = url.deletingPathExtension().lastPathComponent + ".pdf"
                    files.append(["data": pdf.base64EncodedString(), "name": name, "path": ""])
                } else {
                    failed.append(url.lastPathComponent)
                }
            }
            let reply: [String: Any] = ["files": files, "failed": failed]
            DispatchQueue.main.async { done(reply) }
        }
    }

    static func contentType(_ url: URL) -> UTType? {
        (try? url.resourceValues(forKeys: [.contentTypeKey]).contentType) ?? UTType(filenameExtension: url.pathExtension)
    }

    /// Images and PDFs need no AppKit text layout.
    static func isImage(_ url: URL) -> Bool {
        guard let type = contentType(url) else { return false }
        return type.conforms(to: .image) || type.conforms(to: .pdf)
    }

    /// One PDF made from an image or a text document.
    static func convert(_ url: URL) throws -> Data {
        let type = contentType(url)
        if let type, type.conforms(to: .pdf) { return try Data(contentsOf: url) }
        if let type, type.conforms(to: .image) { return try imagePDF(url) }
        return try documentPDF(url)
    }

    /// A one-page PDF holding the image at its real size, shrunk to A4 when it would be larger.
    /// JPEG photos go in as they are, so the PDF is about the size of the photo.
    static func imagePDF(_ url: URL) throws -> Data {
        guard let source = CGImageSourceCreateWithURL(url as CFURL, nil), CGImageSourceGetCount(source) > 0 else {
            throw ToolError("This image could not be read.")
        }
        let props = CGImageSourceCopyPropertiesAtIndex(source, 0, nil) as? [CFString: Any] ?? [:]
        let pixelsW = props[kCGImagePropertyPixelWidth] as? Int ?? 0
        let pixelsH = props[kCGImagePropertyPixelHeight] as? Int ?? 0
        let orientation = props[kCGImagePropertyOrientation] as? Int ?? 1
        let hasAlpha = props[kCGImagePropertyHasAlpha] as? Bool ?? false
        let dpi = max(props[kCGImagePropertyDPIWidth] as? Double ?? 72, 1)
        let uti = CGImageSourceGetType(source) as String? ?? ""
        let isJPEG = UTType(uti)?.conforms(to: .jpeg) ?? false
        let isPNG = UTType(uti)?.conforms(to: .png) ?? false
        guard pixelsW > 0, pixelsH > 0 else { throw ToolError("This image is empty.") }

        let image: CGImage
        if isJPEG, orientation == 1, let provider = CGDataProvider(url: url as CFURL),
           let jpeg = CGImage(jpegDataProviderSource: provider, decode: nil, shouldInterpolate: true, intent: .defaultIntent) {
            image = jpeg
        } else {
            // Decoding through a thumbnail applies the photo's rotation.
            let options: [CFString: Any] = [
                kCGImageSourceCreateThumbnailFromImageAlways: true,
                kCGImageSourceCreateThumbnailWithTransform: true,
                kCGImageSourceThumbnailMaxPixelSize: max(pixelsW, pixelsH),
            ]
            guard let decoded = CGImageSourceCreateThumbnailAtIndex(source, 0, options as CFDictionary) else {
                throw ToolError("This image could not be read.")
            }
            if hasAlpha || isPNG {
                image = decoded
            } else {
                // HEIC, TIFF and rotated photos: store as JPEG so the PDF stays small.
                let jpegData = NSMutableData()
                guard let dest = CGImageDestinationCreateWithData(jpegData, UTType.jpeg.identifier as CFString, 1, nil) else {
                    throw ToolError("This image could not be converted.")
                }
                CGImageDestinationAddImage(dest, decoded, [kCGImageDestinationLossyCompressionQuality: 0.88] as CFDictionary)
                guard CGImageDestinationFinalize(dest), let provider = CGDataProvider(data: jpegData),
                      let jpeg = CGImage(jpegDataProviderSource: provider, decode: nil, shouldInterpolate: true, intent: .defaultIntent)
                else { throw ToolError("This image could not be converted.") }
                image = jpeg
            }
        }

        var size = CGSize(width: Double(image.width) * 72 / dpi, height: Double(image.height) * 72 / dpi)
        let fit = size.width > size.height ? CGSize(width: 842, height: 595) : CGSize(width: 595, height: 842)
        if size.width > fit.width || size.height > fit.height {
            let scale = min(fit.width / size.width, fit.height / size.height)
            size = CGSize(width: (size.width * scale).rounded(), height: (size.height * scale).rounded())
        }
        let out = NSMutableData()
        var box = CGRect(origin: .zero, size: size)
        guard let consumer = CGDataConsumer(data: out),
              let ctx = CGContext(consumer: consumer, mediaBox: &box, nil) else { throw ToolError("The PDF could not be made.") }
        ctx.beginPDFPage(nil)
        ctx.interpolationQuality = .high
        ctx.draw(image, in: box)
        ctx.endPDFPage()
        ctx.closePDF()
        return out as Data
    }

    /// Lays out a Word, RTF, OpenDocument or text file on pages, the way printing it would.
    /// Must run on the main thread (it uses AppKit's text system and printing).
    static func documentPDF(_ url: URL) throws -> Data {
        var attrs: NSDictionary?
        let text: NSAttributedString
        do {
            text = try NSAttributedString(url: url, options: [:], documentAttributes: &attrs)
        } catch {
            throw ToolError("This document could not be read.")
        }
        let info = NSPrintInfo.shared.copy() as! NSPrintInfo
        let doc = attrs as? [NSAttributedString.DocumentAttributeKey: Any] ?? [:]
        if let paper = doc[.paperSize] as? NSSize, paper.width > 100, paper.height > 100 { info.paperSize = paper }
        info.topMargin = doc[.topMargin] as? CGFloat ?? 72
        info.bottomMargin = doc[.bottomMargin] as? CGFloat ?? 72
        info.leftMargin = doc[.leftMargin] as? CGFloat ?? 72
        info.rightMargin = doc[.rightMargin] as? CGFloat ?? 72
        info.horizontalPagination = .fit
        info.verticalPagination = .automatic
        info.isHorizontallyCentered = false
        info.isVerticallyCentered = false

        let width = info.paperSize.width - info.leftMargin - info.rightMargin
        let view = NSTextView(frame: NSRect(x: 0, y: 0, width: width, height: 100))
        view.isVerticallyResizable = true
        view.isHorizontallyResizable = false
        view.textContainer?.widthTracksTextView = true
        view.textContainerInset = .zero
        view.textContainer?.lineFragmentPadding = 0
        view.drawsBackground = false
        view.textStorage?.setAttributedString(text)
        // Plain text files have no font: use a readable one.
        if doc[.documentType] as? NSAttributedString.DocumentType == .plain {
            view.font = NSFont.monospacedSystemFont(ofSize: 10, weight: .regular)
        }
        view.layoutManager?.ensureLayout(for: view.textContainer!)
        view.sizeToFit()

        let tmp = FileManager.default.temporaryDirectory.appendingPathComponent("SmartSign-\(UUID().uuidString).pdf")
        defer { try? FileManager.default.removeItem(at: tmp) }
        info.jobDisposition = .save
        info.dictionary()[NSPrintInfo.AttributeKey.jobSavingURL] = tmp
        let op = NSPrintOperation(view: view, printInfo: info)
        op.showsPrintPanel = false
        op.showsProgressPanel = false
        guard op.run(), let data = try? Data(contentsOf: tmp), PDFDocument(data: data) != nil else {
            throw ToolError("This document could not be laid out.")
        }
        return data
    }

    // MARK: Unlock

    /// The password given doesn't open the PDF.
    struct WrongPassword: Error {}

    /// Opens a password-protected PDF with its password and returns a copy without one. Saving the
    /// unlocked document itself keeps its encryption, so its pages are copied into a new document,
    /// which PDFKit writes unencrypted. The password stays in memory and is never written anywhere.
    static func unlock(_ data: Data, password: String) throws -> Data {
        guard let doc = PDFDocument(data: data) else { throw ToolError("This PDF could not be read.") }
        if doc.isLocked && !doc.unlock(withPassword: password) { throw WrongPassword() }
        let out = PDFDocument()
        if let attributes = doc.documentAttributes { out.documentAttributes = attributes }
        for i in 0..<doc.pageCount {
            guard let page = doc.page(at: i)?.copy() as? PDFPage else { throw ToolError("A page could not be copied.") }
            out.insert(page, at: i)
        }
        guard let result = out.dataRepresentation(), let check = PDFDocument(data: result),
              !check.isEncrypted, check.pageCount == doc.pageCount else {
            throw ToolError("An unlocked copy could not be written.")
        }
        return result
    }

    // MARK: Protect, print

    /// A copy that opens only with this password. The same password is the owner's, so the person who made it
    /// can still change it later. The password stays in memory and is never written anywhere but the PDF itself.
    static func protect(_ data: Data, password: String) throws -> Data {
        guard !password.isEmpty else { throw ToolError("Type a password first.") }
        guard let doc = PDFDocument(data: data), !doc.isLocked else { throw ToolError("This PDF could not be read.") }
        let tmp = FileManager.default.temporaryDirectory.appendingPathComponent("SmartSign-\(UUID().uuidString).pdf")
        defer { try? FileManager.default.removeItem(at: tmp) }
        let options: [PDFDocumentWriteOption: Any] = [.userPasswordOption: password, .ownerPasswordOption: password]
        guard doc.write(to: tmp, withOptions: options), let out = try? Data(contentsOf: tmp) else {
            throw ToolError("The protected copy could not be written.")
        }
        // Checked before it replaces anything: it must be locked, and open with the password.
        guard let check = PDFDocument(data: out), check.isEncrypted, check.isLocked, check.unlock(withPassword: password),
              check.pageCount == doc.pageCount else {
            throw ToolError("The protected copy could not be checked.")
        }
        return out
    }

    /// The system's print dialog for a PDF, shrunk to fit the paper and turned to match it.
    static func printOperation(_ data: Data, title: String) throws -> (op: NSPrintOperation, pages: Int) {
        guard let doc = PDFDocument(data: data), !doc.isLocked, doc.pageCount > 0 else { throw ToolError("This PDF could not be read.") }
        let info = NSPrintInfo.shared.copy() as! NSPrintInfo
        guard let op = doc.printOperation(for: info, scalingMode: .pageScaleDownToFit, autoRotate: true) else {
            throw ToolError("This PDF can’t be printed.")
        }
        op.jobTitle = title
        op.showsPrintPanel = true
        op.showsProgressPanel = true
        return (op, doc.pageCount)
    }

    /// All the text on a PDF's pages, for test runs that check what was printed.
    static func text(_ data: Data) -> String {
        PDFDocument(data: data)?.string ?? ""
    }

    // MARK: Saving several files

    /// Writes the files into the folder, adding " 2", " 3" and so on instead of replacing a file.
    static func write(_ files: [(name: String, data: Data)], into dir: URL) throws -> Int {
        var written = 0
        for file in files {
            let url = uniqueURL(dir.appendingPathComponent(safeName(file.name)))
            try file.data.write(to: url, options: .withoutOverwriting)
            written += 1
        }
        return written
    }

    static func safeName(_ name: String) -> String {
        let cleaned = name.replacingOccurrences(of: "/", with: "-").replacingOccurrences(of: ":", with: "-")
            .trimmingCharacters(in: .whitespacesAndNewlines)
        return cleaned.isEmpty || cleaned.hasPrefix(".") ? "file\(cleaned)" : cleaned
    }

    static func uniqueURL(_ url: URL) -> URL {
        let fm = FileManager.default
        guard fm.fileExists(atPath: url.path) else { return url }
        let dir = url.deletingLastPathComponent()
        let ext = url.pathExtension
        let base = url.deletingPathExtension().lastPathComponent
        for n in 2... {
            let candidate = dir.appendingPathComponent(ext.isEmpty ? "\(base) \(n)" : "\(base) \(n).\(ext)")
            if !fm.fileExists(atPath: candidate.path) { return candidate }
        }
        return url
    }
}

struct ToolError: LocalizedError {
    let message: String
    init(_ message: String) { self.message = message }
    var errorDescription: String? { message }
}

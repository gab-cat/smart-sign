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

    static let imageTypes: [UTType] = [.image]
    static let documentTypes: [UTType] = [
        .rtf, .rtfd, .plainText,
        UTType("org.openxmlformats.wordprocessingml.document"),
        UTType("com.microsoft.word.doc"),
        UTType("org.oasis-open.opendocument.text"),
    ].compactMap { $0 }

    /// One PDF made from an image or a text document.
    static func convert(_ url: URL) throws -> Data {
        let type = (try? url.resourceValues(forKeys: [.contentTypeKey]).contentType) ?? UTType(filenameExtension: url.pathExtension)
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

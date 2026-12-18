// Draws the app icon, a fountain-pen nib on the app's dark blue, as a 1024px PNG.
// This file is the one source of the Smart Sign mark: every other copy of the nib is exported from it.
//
//   icon out.png [A|B|C|D]     one variation (the shipped one when omitted)
//   icon --sheet out.png       every variation side by side at icon sizes, on light and dark
//   icon --exports <repo>      the website's icons and the nib as SVG (see site/assets/README.md)
import AppKit

let shipped = "A" // the variation build.sh puts in the app

func rgb(_ hex: UInt32, _ alpha: CGFloat = 1) -> CGColor {
    CGColor(srgbRed: CGFloat((hex >> 16) & 255) / 255, green: CGFloat((hex >> 8) & 255) / 255,
            blue: CGFloat(hex & 255) / 255, alpha: alpha)
}
func pt(_ x: CGFloat, _ y: CGFloat) -> CGPoint { CGPoint(x: x, y: y) }

/// The macOS icon shape: a superellipse on the 824pt grid, centred in 1024.
func squircle(_ rect: CGRect, n: CGFloat = 5) -> CGPath {
    let path = CGMutablePath()
    let steps = 720
    for i in 0..<steps {
        let t = CGFloat(i) / CGFloat(steps) * 2 * .pi
        let c = cos(t), s = sin(t)
        let x = rect.midX + rect.width / 2 * (c < 0 ? -1 : 1) * pow(abs(c), 2 / n)
        let y = rect.midY + rect.height / 2 * (s < 0 ? -1 : 1) * pow(abs(s), 2 / n)
        if i == 0 { path.move(to: pt(x, y)) } else { path.addLine(to: pt(x, y)) }
    }
    path.closeSubpath()
    return path
}

let tile = squircle(CGRect(x: 100, y: 100, width: 824, height: 824))

// The app's accent is #1e3a8a; the tile runs a little lighter at the top and darker below.
let blueTop = rgb(0x2f52c0), blueBottom = rgb(0x152a6c)

func gradient(_ top: CGColor, _ bottom: CGColor) -> CGGradient {
    CGGradient(colorsSpace: CGColorSpace(name: CGColorSpace.sRGB), colors: [top, bottom] as CFArray, locations: [0, 1])!
}

func fillTile(_ ctx: CGContext, top: CGColor, bottom: CGColor, edge: CGColor) {
    ctx.saveGState()
    ctx.setShadow(offset: CGSize(width: 0, height: -10), blur: 24, color: rgb(0x000000, 0.28))
    ctx.addPath(tile)
    ctx.setFillColor(bottom)
    ctx.fillPath()
    ctx.restoreGState()
    ctx.saveGState()
    ctx.addPath(tile)
    ctx.clip()
    ctx.drawLinearGradient(gradient(top, bottom), start: pt(512, 924), end: pt(512, 100), options: [])
    ctx.addPath(tile) // inner edge: only the inside half of the stroke survives the clip
    ctx.setStrokeColor(edge)
    ctx.setLineWidth(6)
    ctx.strokePath()
    ctx.restoreGState()
}

// MARK: The nib, drawn with its tip at (0, 0) pointing down, 650 tall

func nibOutline() -> CGPath {
    let p = CGMutablePath()
    p.move(to: pt(0, 0))
    p.addCurve(to: pt(192, 372), control1: pt(64, 112), control2: pt(194, 236))
    p.addLine(to: pt(124, 628))
    p.addQuadCurve(to: pt(100, 650), control: pt(118, 650))
    p.addLine(to: pt(-100, 650))
    p.addQuadCurve(to: pt(-124, 628), control: pt(-118, 650))
    p.addLine(to: pt(-192, 372))
    p.addCurve(to: pt(0, 0), control1: pt(-194, 236), control2: pt(-64, 112))
    p.closeSubpath()
    return p
}

/// The slit, the breather hole and the collar line, cut out of the nib.
func nibCuts() -> CGPath {
    let p = CGMutablePath()
    p.addEllipse(in: CGRect(x: -44, y: 350 - 44, width: 88, height: 88))
    p.addRect(CGRect(x: -9, y: -20, width: 18, height: 340))
    p.addRect(CGRect(x: -240, y: 532, width: 480, height: 22))
    return p
}

/// Draws a solid nib with its cut-outs see-through, placed by `transform`.
func solidNib(_ ctx: CGContext, _ color: CGColor, _ transform: CGAffineTransform) {
    var t = transform
    ctx.saveGState()
    ctx.beginTransparencyLayer(auxiliaryInfo: nil)
    ctx.addPath(nibOutline().copy(using: &t)!)
    ctx.setFillColor(color)
    ctx.fillPath()
    ctx.setBlendMode(.clear)
    ctx.addPath(nibCuts().copy(using: &t)!)
    ctx.fillPath()
    ctx.endTransparencyLayer()
    ctx.restoreGState()
}

func place(x: CGFloat, y: CGFloat, scale: CGFloat, degrees: CGFloat = 0) -> CGAffineTransform {
    CGAffineTransform(translationX: x, y: y).rotated(by: degrees * .pi / 180).scaledBy(x: scale, y: scale)
}

// A. Nib: a large white nib standing on its tip.
func drawUpright(_ ctx: CGContext) {
    fillTile(ctx, top: blueTop, bottom: blueBottom, edge: rgb(0xffffff, 0.12))
    solidNib(ctx, rgb(0xffffff), place(x: 512, y: 190, scale: 1.0))
}

// B. Writing: the same nib leaning as it would in a hand.
func drawTilted(_ ctx: CGContext) {
    fillTile(ctx, top: blueTop, bottom: blueBottom, edge: rgb(0xffffff, 0.12))
    solidNib(ctx, rgb(0xffffff), place(x: 322, y: 262, scale: 0.92, degrees: -38))
}

// C. Paper: a dark blue nib on a white tile.
func drawPaper(_ ctx: CGContext) {
    fillTile(ctx, top: rgb(0xffffff), bottom: rgb(0xe8ebf4), edge: rgb(0x000000, 0.06))
    solidNib(ctx, rgb(0x1e3a8a), place(x: 512, y: 190, scale: 1.0))
}

// D. Line: the nib drawn as one even stroke, like the app's own icons.
func drawLine(_ ctx: CGContext) {
    fillTile(ctx, top: blueTop, bottom: blueBottom, edge: rgb(0xffffff, 0.12))
    var t = place(x: 512, y: 226, scale: 0.9)
    ctx.saveGState()
    ctx.setStrokeColor(rgb(0xffffff))
    ctx.setLineWidth(40)
    ctx.setLineCap(.round)
    ctx.setLineJoin(.round)
    ctx.addPath(nibOutline().copy(using: &t)!)
    ctx.strokePath()
    let slit = CGMutablePath()
    slit.move(to: pt(0, 10))
    slit.addLine(to: pt(0, 300))
    slit.addEllipse(in: CGRect(x: -34, y: 350 - 34, width: 68, height: 68))
    slit.move(to: pt(-146, 543))
    slit.addLine(to: pt(146, 543))
    ctx.addPath(slit.copy(using: &t)!)
    ctx.strokePath()
    ctx.restoreGState()
}

let designs: [(key: String, name: String, draw: (CGContext) -> Void)] = [
    ("A", "Nib", drawUpright), ("B", "Writing", drawTilted), ("C", "Paper", drawPaper), ("D", "Line", drawLine),
]

func render(_ draw: (CGContext) -> Void) -> CGImage {
    let ctx = CGContext(data: nil, width: 1024, height: 1024, bitsPerComponent: 8, bytesPerRow: 0,
                        space: CGColorSpace(name: CGColorSpace.sRGB)!,
                        bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue)!
    draw(ctx)
    return ctx.makeImage()!
}

func writePNG(_ image: CGImage, _ path: String) {
    let rep = NSBitmapImageRep(cgImage: image)
    try! rep.representation(using: .png, properties: [:])!.write(to: URL(fileURLWithPath: path))
}

func sheet(_ path: String) {
    let w = 2400, h = 1250
    let ctx = CGContext(data: nil, width: w, height: h, bitsPerComponent: 8, bytesPerRow: 0,
                        space: CGColorSpace(name: CGColorSpace.sRGB)!,
                        bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue)!
    ctx.interpolationQuality = .high
    ctx.setFillColor(rgb(0xf3f4f6))
    ctx.fill(CGRect(x: 0, y: 0, width: w, height: h))
    ctx.setFillColor(rgb(0x0b0d12))
    ctx.fill(CGRect(x: 0, y: 0, width: w, height: 330))
    NSGraphicsContext.current = NSGraphicsContext(cgContext: ctx, flipped: false)
    for (i, d) in designs.enumerated() {
        let x0 = CGFloat(i * 600)
        let image = render(d.draw)
        let label = "\(d.key)  \(d.name)" + (d.key == shipped ? "  (in the app now)" : "")
        NSAttributedString(string: label, attributes: [
            .font: NSFont.systemFont(ofSize: 32, weight: .semibold), .foregroundColor: NSColor(cgColor: rgb(0x1d1d20))!,
        ]).draw(at: pt(x0 + 70, CGFloat(h) - 96))
        ctx.draw(image, in: CGRect(x: x0 + 90, y: CGFloat(h) - 560, width: 420, height: 420))
        for y in [470.0, 100.0] {
            var x = x0 + 70
            for size in [128.0, 64.0, 32.0, 16.0] {
                ctx.draw(image, in: CGRect(x: x, y: y + (128 - size) / 2, width: size, height: size))
                x += size + 44
            }
        }
    }
    let rep = NSBitmapImageRep(cgImage: ctx.makeImage()!)
    try! rep.representation(using: .png, properties: [:])!.write(to: URL(fileURLWithPath: path))
}


// MARK: Exports for the website and the app's web page

/// SVG path data for a CGPath drawn in this file's coordinates (y up), flipped so y runs down from `top`.
func svgPath(_ path: CGPath, top: CGFloat) -> String {
    var d = ""
    let n = { (v: CGFloat) in String(format: "%.1f", Double(v)).replacingOccurrences(of: ".0", with: "") }
    let p = { (q: CGPoint) in "\(n(q.x)) \(n(top - q.y))" }
    path.applyWithBlock { el in
        let e = el.pointee
        switch e.type {
        case .moveToPoint: d += "M\(p(e.points[0]))"
        case .addLineToPoint: d += "L\(p(e.points[0]))"
        case .addQuadCurveToPoint: d += "Q\(p(e.points[0])) \(p(e.points[1]))"
        case .addCurveToPoint: d += "C\(p(e.points[0])) \(p(e.points[1])) \(p(e.points[2]))"
        case .closeSubpath: d += "Z"
        @unknown default: break
        }
    }
    return d
}

/// The nib alone, tip down, in a 400 by 680 box: the outline with the slit, breather hole and collar cut out.
/// The website and the app use it as a CSS mask, so it takes the colour of the text around it.
func nibSVG() -> String {
    let outline = svgPath(nibOutline(), top: 650)
    let cuts = svgPath(nibCuts(), top: 650)
    return """
    <svg xmlns="http://www.w3.org/2000/svg" viewBox="-200 -10 400 680">\
    <mask id="cut" maskUnits="userSpaceOnUse" x="-260" y="-40" width="520" height="760">\
    <rect x="-260" y="-40" width="520" height="760" fill="#fff"/><path d="\(cuts)" fill="#000"/></mask>\
    <path d="\(outline)" mask="url(#cut)"/></svg>
    """
}

/// The full icon as SVG, cropped to the tile, for the favicon: the blue squircle and the white nib.
func iconSVG() -> String {
    let shape = squircle(CGRect(x: 100, y: 100, width: 824, height: 824))
    // A lighter outline of the same superellipse: 96 points are plenty at favicon sizes.
    let coarse = CGMutablePath()
    var i = 0
    shape.applyWithBlock { el in
        if i % 15 == 0 || el.pointee.type == .closeSubpath {
            if el.pointee.type == .closeSubpath { coarse.closeSubpath() } else if coarse.isEmpty { coarse.move(to: el.pointee.points[0]) } else { coarse.addLine(to: el.pointee.points[0]) }
        }
        i += 1
    }
    var t = place(x: 512, y: 190, scale: 1.0)
    let outline = svgPath(nibOutline().copy(using: &t)!, top: 1024)
    let cuts = svgPath(nibCuts().copy(using: &t)!, top: 1024)
    return """
    <svg xmlns="http://www.w3.org/2000/svg" viewBox="100 100 824 824">\
    <defs><linearGradient id="g" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#2f52c0"/><stop offset="1" stop-color="#152a6c"/></linearGradient>\
    <mask id="cut" maskUnits="userSpaceOnUse" x="0" y="0" width="1024" height="1024"><rect width="1024" height="1024" fill="#fff"/><path d="\(cuts)" fill="#000"/></mask></defs>\
    <path d="\(svgPath(coarse, top: 1024))" fill="url(#g)"/><path d="\(outline)" fill="#fff" mask="url(#cut)"/></svg>
    """
}

/// The icon for places that cut their own corners (Apple touch icon): the tile's gradient to the edges, the nib larger.
func drawFullBleed(_ ctx: CGContext) {
    ctx.drawLinearGradient(gradient(blueTop, blueBottom), start: pt(512, 1024), end: pt(512, 0), options: [])
    solidNib(ctx, rgb(0xffffff), place(x: 512, y: 150, scale: 1.12))
}

/// Draws `draw` into a square PNG of `size` pixels, showing the `crop` part of the 1024 canvas.
func writeScaled(_ draw: (CGContext) -> Void, _ size: Int, _ path: String, crop: CGRect = CGRect(x: 0, y: 0, width: 1024, height: 1024)) {
    let ctx = CGContext(data: nil, width: size, height: size, bitsPerComponent: 8, bytesPerRow: 0,
                        space: CGColorSpace(name: CGColorSpace.sRGB)!,
                        bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue)!
    ctx.interpolationQuality = .high
    let k = CGFloat(size) / crop.width
    ctx.scaleBy(x: k, y: k)
    ctx.translateBy(x: -crop.minX, y: -crop.minY)
    draw(ctx)
    writePNG(ctx.makeImage()!, path)
}

func exports(_ repo: String) {
    let site = repo + "/site/assets"
    let web = repo + "/web/src/assets/brand"
    let tileOnly = CGRect(x: 92, y: 92, width: 840, height: 840) // the tile and its edge, without the drop shadow's margin
    let flat: (CGContext) -> Void = { ctx in
        ctx.saveGState()
        ctx.addPath(tile)
        ctx.clip()
        ctx.drawLinearGradient(gradient(blueTop, blueBottom), start: pt(512, 924), end: pt(512, 100), options: [])
        ctx.restoreGState()
        solidNib(ctx, rgb(0xffffff), place(x: 512, y: 190, scale: 1.0))
    }
    writeScaled(drawUpright, 256, site + "/icon-256.png")
    writeScaled(drawUpright, 512, site + "/icon-512.png")
    writeScaled(drawFullBleed, 180, site + "/apple-touch-icon.png")
    writeScaled(flat, 32, site + "/favicon-32.png", crop: tileOnly)
    writeScaled(flat, 64, site + "/favicon-64.png", crop: tileOnly)
    try! iconSVG().write(toFile: site + "/favicon.svg", atomically: true, encoding: .utf8)
    for dir in [site + "/brand", web] {
        try? FileManager.default.createDirectory(atPath: dir, withIntermediateDirectories: true)
        try! nibSVG().write(toFile: dir + "/nib.svg", atomically: true, encoding: .utf8)
    }
    print("Wrote the icons to \(site) and nib.svg to \(site)/brand and \(web)")
}

let args = Array(CommandLine.arguments.dropFirst())
if args.first == "--exports" {
    exports(args.count > 1 ? args[1] : ".")
} else if args.first == "--sheet" {
    sheet(args.count > 1 ? args[1] : "icons.png")
} else {
    let key = args.count > 1 ? args[1] : shipped
    let design = designs.first { $0.key == key } ?? designs[0]
    writePNG(render(design.draw), args.first ?? "icon.png")
}

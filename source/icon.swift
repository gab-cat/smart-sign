// Draws the app icon, a fountain-pen nib on the app's dark blue, as a 1024px PNG.
//
//   icon out.png [A|B|C|D]     one variation (the shipped one when omitted)
//   icon --sheet out.png       every variation side by side at icon sizes, on light and dark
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

let args = Array(CommandLine.arguments.dropFirst())
if args.first == "--sheet" {
    sheet(args.count > 1 ? args[1] : "icons.png")
} else {
    let key = args.count > 1 ? args[1] : shipped
    let design = designs.first { $0.key == key } ?? designs[0]
    writePNG(render(design.draw), args.first ?? "icon.png")
}

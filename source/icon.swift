// Draws the app icon (a page with a signature on a line) as a 1024px PNG.
import AppKit

let size = 1024
let out = CommandLine.arguments.count > 1 ? CommandLine.arguments[1] : "icon.png"
let ctx = CGContext(
    data: nil, width: size, height: size, bitsPerComponent: 8, bytesPerRow: 0,
    space: CGColorSpaceCreateDeviceRGB(), bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue
)!

// macOS icon grid: 824pt rounded square centred in 1024.
let tile = CGRect(x: 100, y: 100, width: 824, height: 824)
let tilePath = CGPath(roundedRect: tile, cornerWidth: 186, cornerHeight: 186, transform: nil)
ctx.addPath(tilePath)
ctx.setFillColor(CGColor(red: 0.141, green: 0.341, blue: 0.839, alpha: 1))
ctx.fillPath()

// Paper sheet.
let sheet = CGRect(x: 262, y: 190, width: 500, height: 644)
ctx.addPath(CGPath(roundedRect: sheet, cornerWidth: 26, cornerHeight: 26, transform: nil))
ctx.setFillColor(CGColor(red: 1, green: 1, blue: 1, alpha: 1))
ctx.fillPath()

// Text lines on the sheet.
ctx.setFillColor(CGColor(red: 0.84, green: 0.86, blue: 0.9, alpha: 1))
for (i, w) in [330.0, 380, 300, 360].enumerated() {
    let r = CGRect(x: 322, y: 712 - Double(i) * 50, width: w, height: 20)
    ctx.addPath(CGPath(roundedRect: r, cornerWidth: 10, cornerHeight: 10, transform: nil))
    ctx.fillPath()
}

// Signature line.
ctx.setStrokeColor(CGColor(red: 0.55, green: 0.57, blue: 0.62, alpha: 1))
ctx.setLineWidth(8)
ctx.setLineCap(.round)
ctx.move(to: CGPoint(x: 322, y: 300))
ctx.addLine(to: CGPoint(x: 702, y: 300))
ctx.strokePath()

// Signature stroke.
ctx.setStrokeColor(CGColor(red: 0.09, green: 0.13, blue: 0.31, alpha: 1))
ctx.setLineWidth(20)
ctx.setLineCap(.round)
ctx.setLineJoin(.round)
ctx.move(to: CGPoint(x: 336, y: 322))
ctx.addCurve(to: CGPoint(x: 430, y: 380), control1: CGPoint(x: 360, y: 480), control2: CGPoint(x: 430, y: 470))
ctx.addCurve(to: CGPoint(x: 520, y: 350), control1: CGPoint(x: 430, y: 300), control2: CGPoint(x: 480, y: 300))
ctx.addCurve(to: CGPoint(x: 600, y: 360), control1: CGPoint(x: 550, y: 390), control2: CGPoint(x: 570, y: 330))
ctx.addCurve(to: CGPoint(x: 690, y: 372), control1: CGPoint(x: 630, y: 390), control2: CGPoint(x: 660, y: 370))
ctx.strokePath()

let image = ctx.makeImage()!
let rep = NSBitmapImageRep(cgImage: image)
try! rep.representation(using: .png, properties: [:])!.write(to: URL(fileURLWithPath: out))

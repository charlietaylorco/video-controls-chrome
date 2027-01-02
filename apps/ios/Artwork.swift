// Regenerate the opaque app icon and installable web icons from the same
// drawing. Run from the repository root with swift apps/ios/Artwork.swift.
import CoreGraphics
import ImageIO
import UniformTypeIdentifiers
import Foundation

private let space = CGColorSpace(name: CGColorSpace.sRGB)!
private func color(_ value: UInt32, _ alpha: CGFloat = 1) -> CGColor {
    CGColor(colorSpace: space, components: [
        CGFloat((value >> 16) & 255) / 255, CGFloat((value >> 8) & 255) / 255,
        CGFloat(value & 255) / 255, alpha
    ])!
}

private func render(size: Int, file: String) throws {
    let context = CGContext(data: nil, width: size, height: size, bitsPerComponent: 8,
        bytesPerRow: 4 * size, space: space, bitmapInfo: CGImageAlphaInfo.noneSkipLast.rawValue)!
    let scale = CGFloat(size) / 1024
    context.translateBy(x: 0, y: CGFloat(size))
    context.scaleBy(x: scale, y: -scale)
    let canvas = CGRect(x: 0, y: 0, width: 1024, height: 1024)
    func gradient(_ path: CGPath, _ values: [UInt32]) {
        context.saveGState()
        context.addPath(path)
        context.clip()
        let rect = path.boundingBox
        let colors = values.map { color($0) }
        let value = CGGradient(colorsSpace: space, colors: colors as CFArray, locations: nil)!
        context.drawLinearGradient(value, start: CGPoint(x: 512, y: rect.minY),
            end: CGPoint(x: 512, y: rect.maxY), options: [])
        context.restoreGState()
    }
    func round(_ rect: CGRect, _ radius: CGFloat) -> CGPath {
        CGPath(roundedRect: rect, cornerWidth: radius, cornerHeight: radius, transform: nil)
    }
    gradient(CGPath(rect: canvas, transform: nil), [0x363339,0x1c1a1f,0x131216])
    context.saveGState()
    context.setShadow(offset: CGSize(width: 0, height: -23), blur: 55, color: color(0x090711, 0.6))
    context.setStrokeColor(color(0xf1680b))
    context.setLineCap(.round)
    context.setLineWidth(43)
    for side: CGFloat in [-1, 1] {
        let end = CGPoint(x: 512 + side * 182, y: 171)
        context.move(to: CGPoint(x: 512 + side * 61, y: 340))
        context.addLine(to: end)
        context.strokePath()
        gradient(CGPath(ellipseIn: CGRect(x: end.x-42, y: end.y-42, width: 84, height: 84), transform: nil),
            [0xffbf58,0xff7a08,0xe04804])
    }
    gradient(round(CGRect(x: 122, y: 272, width: 780, height: 600), 183), [0xffa128,0xfa6507,0xe14000])
    context.restoreGState()
    gradient(round(CGRect(x: 128, y: 278, width: 768, height: 570), 177), [0xffc257,0xff7008,0xf05002])
    gradient(round(CGRect(x: 189, y: 345, width: 646, height: 446), 127), [0xa73400,0xff9a3a])
    gradient(round(CGRect(x: 194, y: 350, width: 636, height: 430), 122), [0x131116,0x252128])
    context.setFillColor(color(0xffeed3))
    for rect in [CGRect(x: 300, y: 500, width: 419, height: 49),
                 CGRect(x: 300, y: 597, width: 309, height: 49)] {
        context.addPath(round(rect, 24))
        context.fillPath()
    }
    let destination = URL(fileURLWithPath: file)
    try FileManager.default.createDirectory(at: destination.deletingLastPathComponent(), withIntermediateDirectories: true)
    let output = CGImageDestinationCreateWithURL(destination as CFURL, UTType.png.identifier as CFString, 1, nil)!
    CGImageDestinationAddImage(output, context.makeImage()!, nil)
    precondition(CGImageDestinationFinalize(output))
}

if !CommandLine.arguments.contains("--action-only") {
    try render(size: 1024, file: "apps/ios/App/Assets.xcassets/AppIcon.appiconset/Watchlater.png")
    for size in [180, 192, 512] { try render(size: size, file: "apps/icons/watchlater-\(size).png") }
}

// iOS tints the action's alpha mask. Keep the screen and background clear.
private func actionIcon() throws {
    let ctx = CGContext(data: nil, width: 1024, height: 1024, bitsPerComponent: 8,
        bytesPerRow: 4096, space: space, bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue)!
    ctx.setLineCap(.round)
    ctx.setLineJoin(.round)
    ctx.setLineWidth(72)
    ctx.setStrokeColor(color(0))
    func stroke(_ points: [CGPoint]) {
        ctx.addLines(between: points)
        ctx.strokePath()
    }
    stroke([CGPoint(x: 346, y: 902), CGPoint(x: 491, y: 744), CGPoint(x: 636, y: 902)])
    ctx.addPath(CGPath(roundedRect: CGRect(x: 82, y: 160, width: 818, height: 586),
                       cornerWidth: 154, cornerHeight: 154, transform: nil))
    ctx.strokePath()
    ctx.setFillColor(color(0))
    ctx.addLines(between: [CGPoint(x: 391, y: 582), CGPoint(x: 617, y: 453), CGPoint(x: 391, y: 324)])
    ctx.closePath()
    ctx.setLineWidth(45)
    ctx.drawPath(using: .fillStroke)
    ctx.setBlendMode(.clear)
    ctx.fillEllipse(in: CGRect(x: 546, y: -48, width: 504, height: 504))
    ctx.setBlendMode(.normal)
    ctx.fillEllipse(in: CGRect(x: 594, y: 0, width: 408, height: 408))
    ctx.setBlendMode(.clear)
    ctx.setLineWidth(58)
    stroke([CGPoint(x: 798, y: 100), CGPoint(x: 798, y: 308)])
    stroke([CGPoint(x: 694, y: 204), CGPoint(x: 902, y: 204)])
    let url = URL(fileURLWithPath: "apps/ios/Action/Assets.xcassets/ActionIcon.appiconset/Action.png")
    let out = CGImageDestinationCreateWithURL(url as CFURL, UTType.png.identifier as CFString, 1, nil)!
    CGImageDestinationAddImage(out, ctx.makeImage()!, nil)
    precondition(CGImageDestinationFinalize(out))
}
try actionIcon()

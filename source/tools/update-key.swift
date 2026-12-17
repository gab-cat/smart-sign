// Ed25519 keys and signatures for Sign's updates. Run with `xcrun swift update-key.swift ...`.
//
//   new                         prints a new private key (keep it secret), then its public key
//   public                      prints the public key of SIGN_UPDATE_PRIVATE_KEY
//   sign FILE                   prints FILE's signature, made with SIGN_UPDATE_PRIVATE_KEY
//   verify FILE SIGNATURE KEY   exits 1 unless SIGNATURE is valid for FILE under public KEY
import CryptoKit
import Foundation

func fail(_ message: String) -> Never {
    FileHandle.standardError.write(Data((message + "\n").utf8))
    exit(1)
}

func privateKey() -> Curve25519.Signing.PrivateKey {
    guard let b64 = ProcessInfo.processInfo.environment["SIGN_UPDATE_PRIVATE_KEY"],
          let raw = Data(base64Encoded: b64.trimmingCharacters(in: .whitespacesAndNewlines)),
          let key = try? Curve25519.Signing.PrivateKey(rawRepresentation: raw)
    else { fail("SIGN_UPDATE_PRIVATE_KEY is missing or isn't a base64 Ed25519 key.") }
    return key
}

func read(_ path: String) -> Data {
    guard let data = FileManager.default.contents(atPath: path) else { fail("Can't read \(path)") }
    return data
}

let args = Array(CommandLine.arguments.dropFirst())
switch args.first {
case "new":
    let key = Curve25519.Signing.PrivateKey()
    print(key.rawRepresentation.base64EncodedString())
    print(key.publicKey.rawRepresentation.base64EncodedString())
case "public":
    print(privateKey().publicKey.rawRepresentation.base64EncodedString())
case "sign" where args.count == 2:
    print(try privateKey().signature(for: read(args[1])).base64EncodedString())
case "verify" where args.count == 4:
    guard let sig = Data(base64Encoded: args[2]),
          let raw = Data(base64Encoded: args[3]),
          let key = try? Curve25519.Signing.PublicKey(rawRepresentation: raw),
          key.isValidSignature(sig, for: read(args[1]))
    else { fail("Signature check failed: the private key doesn't match the app's public key.") }
    print("Signature OK")
default:
    fail("Usage: update-key.swift new | public | sign FILE | verify FILE SIGNATURE PUBLICKEY")
}

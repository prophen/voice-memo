#if DEBUG && LOCAL_UPLOAD
import Foundation
import Security

final class UploadTrust: NSObject, URLSessionTaskDelegate, Sendable {
    private let host: String
    private let port: Int
    private let authority: Data

    init(origin: String, authority: Data) throws {
        guard let url = URL(string: origin), url.scheme == "https", let host = url.host,
              SecCertificateCreateWithData(nil, authority as CFData) != nil else {
            throw URLError(.secureConnectionFailed)
        }
        self.host = host
        port = url.port ?? 443
        self.authority = authority
    }

    func matches(_ space: URLProtectionSpace) -> Bool {
        space.proxyType == nil && space.protocol == "https" && space.host == host && space.port == port
            && space.authenticationMethod == NSURLAuthenticationMethodServerTrust
    }

    func accepts(_ trust: SecTrust) -> Bool {
        // Keep URLSession's policies and require TLS server identity for this IP as well.
        var policies: CFArray?
        guard let anchor = SecCertificateCreateWithData(nil, authority as CFData),
              SecTrustCopyPolicies(trust, &policies) == errSecSuccess,
              var required = policies as? [SecPolicy] else { return false }
        required.append(SecPolicyCreateSSL(true, host as CFString))
        guard SecTrustSetPolicies(trust, required as CFArray) == errSecSuccess,
              SecTrustSetAnchorCertificates(trust, [anchor] as CFArray) == errSecSuccess,
              SecTrustSetAnchorCertificatesOnly(trust, true) == errSecSuccess,
              SecTrustEvaluateWithError(trust, nil),
              let chain = SecTrustCopyCertificateChain(trust) as? [SecCertificate],
              chain.count > 1, let root = chain.last else { return false }
        return SecCertificateCopyData(root) as Data == authority
    }

    func urlSession(_ session: URLSession, didReceive challenge: URLAuthenticationChallenge,
                    completionHandler: @escaping @Sendable (URLSession.AuthChallengeDisposition, URLCredential?) -> Void) {
        let space = challenge.protectionSpace
        guard matches(space), let trust = space.serverTrust, accepts(trust) else {
            completionHandler(.cancelAuthenticationChallenge, nil)
            return
        }
        completionHandler(.useCredential, URLCredential(trust: trust))
    }

    func urlSession(_ session: URLSession, task: URLSessionTask, willPerformHTTPRedirection response: HTTPURLResponse,
                    newRequest request: URLRequest, completionHandler: @escaping @Sendable (URLRequest?) -> Void) {
        completionHandler(nil)
    }
}
#endif

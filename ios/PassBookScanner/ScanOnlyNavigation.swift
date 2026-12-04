import Foundation
import WebKit

/// The navigation rules of a locked profile (`navigation: scanOnly`). The main frame stays on `/scan` of the
/// app origin. Nothing opens externally, nothing opens a window, the sign-in intercept never runs and no
/// download starts. Pure: `NavigationPolicy` helpers and a value, so every refusal is unit tested.
enum ScanOnlyNavigation {
    static func plan(_ info: NavigationInfo, debugOrigin: WebOrigin? = DebugStartURL.origin) -> NavigationPolicy.Plan {
        guard let url = info.url, !info.isTargetNil, !info.shouldDownload, !NavigationPolicy.isIssuer(url) else { return .cancel }
        if info.isMainFrameTarget {
            let onScan = NavigationPolicy.isBridgeURL(url, debugOrigin: debugOrigin) && NavigationPolicy.isScanPath(url.path)
            return onScan ? .allow : .cancel
        }
        let verdict = NavigationPolicy.decide(url: url, isMainFrame: false, isTargetFrameNil: false,
                                              isLinkTap: info.isLinkTap, debugOrigin: debugOrigin)
        return verdict == .allow ? .allow : .cancel
    }

    /// A refused main-frame action leaves a blank screen when no scanner page is up: offer Reload then.
    static func showsErrorAfterCancel(currentURL: URL?, hasCover: Bool) -> Bool {
        hasCover || !NavigationPolicy.isBridgeURL(currentURL)
    }

    /// Link preview and the text menus (Share, Look Up, Print) are off while locked.
    @MainActor
    static func configure(webView: WKWebView, locked: Bool) {
        webView.allowsLinkPreview = !locked
        webView.configuration.preferences.isTextInteractionEnabled = !locked
    }

    /// A main-frame response a locked page may not show: anything WebKit cannot render, or an attachment.
    static func allowsResponse(canShowMIMEType: Bool, contentDisposition: String?) -> Bool {
        guard canShowMIMEType else { return false }
        let disposition = contentDisposition?.trimmingCharacters(in: .whitespaces).lowercased() ?? ""
        return !disposition.hasPrefix("attachment")
    }

    /// Document-start script for every frame of a locked profile: no file chooser, print or share. WebKit has
    /// no iOS 17 delegate for these, so this is defence in depth; the OS lock is the boundary.
    static let lockScript = """
      (() => {
        const stop = (e) => { const t = e.target; if (t && t.tagName === 'INPUT' && String(t.type).toLowerCase() === 'file') { e.preventDefault(); e.stopImmediatePropagation(); } };
        document.addEventListener('click', stop, true);
        const click = HTMLInputElement.prototype.click;
        HTMLInputElement.prototype.click = function () { if (String(this.type).toLowerCase() === 'file') return; return click.call(this); };
        const showPicker = HTMLInputElement.prototype.showPicker;
        HTMLInputElement.prototype.showPicker = function () { if (String(this.type).toLowerCase() === 'file') return; return showPicker.call(this); };
        try {
          const style = document.createElement('style');
          style.textContent = '*{-webkit-touch-callout:none!important}*:not(input):not(textarea){-webkit-user-select:none!important;user-select:none!important}';
          (document.head || document.documentElement).appendChild(style);
        } catch (e) {}
        try { Object.defineProperty(window, 'print', { value: () => {}, configurable: false }); } catch (e) {}
        try {
          Object.defineProperty(navigator, 'share', { value: () => Promise.reject(new DOMException('Not permitted', 'NotAllowedError')), configurable: false });
          Object.defineProperty(navigator, 'canShare', { value: () => false, configurable: false });
        } catch (e) {}
      })();
      """
}

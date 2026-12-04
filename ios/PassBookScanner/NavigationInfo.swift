import WebKit

/// One navigation as the policy sees it. A value, so the policy is testable without a web view.
struct NavigationInfo: Equatable {
    var url: URL?
    var isLinkTap = false
    /// The navigation loads into the main frame.
    var isMainFrameTarget = true
    /// A new window (`target=_blank`, `window.open`): no target frame yet.
    var isTargetNil = false
    /// The frame that asked is the main frame. A subframe or a missing source is not trusted to start a sign-in.
    var sourceIsMainFrame = true
    /// WebKit would turn this navigation into a download.
    var shouldDownload = false
}

extension NavigationInfo {
    @MainActor init(_ action: WKNavigationAction) {
        self.init(url: action.request.url,
                  isLinkTap: action.navigationType == .linkActivated,
                  isMainFrameTarget: action.targetFrame?.isMainFrame == true,
                  isTargetNil: action.targetFrame == nil,
                  sourceIsMainFrame: action.sourceFrame.isMainFrame,
                  shouldDownload: action.shouldPerformDownload)
    }
}

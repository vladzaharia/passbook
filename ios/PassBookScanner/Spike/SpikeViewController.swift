#if DEBUG
import UIKit

/// NR-S1 spike screen. Debug only. Reached by a three-finger double tap on the scanner, or the launch
/// argument `-NRS1_SPIKE`.
@MainActor
final class SpikeViewController: UIViewController {
    private let log = SpikeLog()
    private lazy var usb = SpikeUsbProbe(log: log)
    private lazy var ble = SpikeBleProbe(log: log)
    private let textView = UITextView()
    private var busy = false
    private var unbonded = true

    static let launchArgument = "-NRS1_SPIKE"

    static func present(from presenter: UIViewController) {
        guard presenter.presentedViewController == nil else { return }
        let vc = SpikeViewController()
        vc.modalPresentationStyle = .fullScreen
        presenter.present(vc, animated: true)
    }

    override func viewDidLoad() {
        super.viewDidLoad()
        view.backgroundColor = .systemBackground
        log.add(.info, "NR-S1 spike \(Bundle.main.object(forInfoDictionaryKey: "CFBundleShortVersionString") ?? "?") on \(UIDevice.current.model) iOS \(UIDevice.current.systemVersion)")

        let scroll = UIScrollView()
        let stack = UIStackView()
        stack.axis = .vertical
        stack.spacing = 6
        stack.addArrangedSubview(section("USB-C (TKSmartCard)"))
        stack.addArrangedSubview(button("1 Slots, state, ATR") { await $0.usb.listSlots() })
        stack.addArrangedSubview(button("2 UID, type 2, type 4 NDEF") { await $0.usb.readCards() })
        stack.addArrangedSubview(section("BLE (ACR1555U)"))
        stack.addArrangedSubview(button("3 Scan and connect") { await $0.ble.scanAndConnect() })
        stack.addArrangedSubview(button("4 GATT dump (G1, MTU)") { await $0.ble.dump() })
        stack.addArrangedSubview(button("5 G3 probe, unbonded") { $0.unbonded = true; await $0.ble.g3Probe("unbonded") })
        stack.addArrangedSubview(row([
            button("Dialog shown") { $0.ble.recordDialog(shown: true, unbonded: $0.unbonded) },
            button("No dialog") { $0.ble.recordDialog(shown: false, unbonded: $0.unbonded) },
        ]))
        stack.addArrangedSubview(button("6 G3 probe, after pairing") { $0.unbonded = false; await $0.ble.g3Probe("bonded") })
        stack.addArrangedSubview(button("7 Reconnect, re-probe") { $0.unbonded = false; await $0.ble.reconnectAndProbe() })
        stack.addArrangedSubview(button("8 CCID: G2, mode, battery, ATR, UID") { await $0.ble.ccidExchange() })
        stack.addArrangedSubview(button("9 NTAG 424 NDEF over BLE") { await $0.ble.ntag424() })
        stack.addArrangedSubview(button("Disconnect") { $0.ble.disconnect() })
        stack.addArrangedSubview(section("Log"))
        stack.addArrangedSubview(row([
            button("Copy log") { $0.copyLog() },
            button("Clear") { $0.log.clear() },
            button("Close") { $0.dismiss(animated: true) },
        ]))

        textView.isEditable = false
        textView.font = .monospacedSystemFont(ofSize: 11, weight: .regular)
        textView.backgroundColor = .secondarySystemBackground
        textView.layer.cornerRadius = 8
        textView.heightAnchor.constraint(equalToConstant: 360).isActive = true
        stack.addArrangedSubview(textView)

        stack.translatesAutoresizingMaskIntoConstraints = false
        scroll.addSubview(stack)
        scroll.translatesAutoresizingMaskIntoConstraints = false
        view.addSubview(scroll)
        NSLayoutConstraint.activate([
            scroll.topAnchor.constraint(equalTo: view.safeAreaLayoutGuide.topAnchor),
            scroll.bottomAnchor.constraint(equalTo: view.safeAreaLayoutGuide.bottomAnchor),
            scroll.leadingAnchor.constraint(equalTo: view.leadingAnchor),
            scroll.trailingAnchor.constraint(equalTo: view.trailingAnchor),
            stack.topAnchor.constraint(equalTo: scroll.contentLayoutGuide.topAnchor, constant: 8),
            stack.bottomAnchor.constraint(equalTo: scroll.contentLayoutGuide.bottomAnchor, constant: -8),
            stack.leadingAnchor.constraint(equalTo: scroll.frameLayoutGuide.leadingAnchor, constant: 16),
            stack.trailingAnchor.constraint(equalTo: scroll.frameLayoutGuide.trailingAnchor, constant: -16),
        ])
        log.onChange = { [weak self] in self?.refresh() }
        refresh()
    }

    private func refresh() {
        textView.text = log.render()
        let end = NSRange(location: max(0, textView.text.count - 1), length: 1)
        textView.scrollRangeToVisible(end)
    }

    private func copyLog() {
        let header = "NR-S1 \(UIDevice.current.name) \(UIDevice.current.model) iOS \(UIDevice.current.systemVersion)"
        UIPasteboard.general.string = log.render(header: header)
        log.add(.info, "log copied to the pasteboard")
    }

    private func section(_ title: String) -> UILabel {
        let l = UILabel()
        l.text = title
        l.font = .preferredFont(forTextStyle: .headline)
        return l
    }

    private func row(_ views: [UIView]) -> UIStackView {
        let s = UIStackView(arrangedSubviews: views)
        s.axis = .horizontal
        s.spacing = 6
        s.distribution = .fillEqually
        return s
    }

    private func button(_ title: String, _ action: @escaping @MainActor (SpikeViewController) async -> Void) -> UIButton {
        var config = UIButton.Configuration.tinted()
        config.title = title
        let b = UIButton(configuration: config, primaryAction: UIAction { [weak self] _ in
            guard let self, !self.busy else { return }
            self.busy = true
            self.log.add(.info, "> \(title)")
            Task { @MainActor in
                await action(self)
                self.busy = false
                self.log.add(.info, "< done")
            }
        })
        return b
    }
}
#endif

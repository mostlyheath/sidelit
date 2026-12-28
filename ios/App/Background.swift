import BackgroundTasks
import SwiftUI
import UIKit
import UserNotifications

@MainActor
enum InboxRefresh {
    static let identifier = "com.mostlyheath.sidelit.ios.inbox"
    static let enabledKey = "inbox.refresh"
    static let alertsKey = "inbox.alerts"

    private static var enabled: Bool { UserDefaults.standard.bool(forKey: enabledKey) }
    private static var alerts: Bool { UserDefaults.standard.bool(forKey: alertsKey) }

    @discardableResult
    static func schedule() -> Bool {
        guard enabled else {
            BGTaskScheduler.shared.cancel(taskRequestWithIdentifier: identifier)
            return true
        }
        let request = BGAppRefreshTaskRequest(identifier: identifier)
        request.earliestBeginDate = Date(timeIntervalSinceNow: 15 * 60)
        do {
            try BGTaskScheduler.shared.submit(request)
            return true
        } catch { return false }
    }

    static func receivedNewReports(in library: Library, sync: @MainActor () async -> Void) async -> Bool {
        // A previous wake may have initialized the library while locked.
        // Load the catalog before taking the baseline for notifications.
        guard !Task.isCancelled, library.unlock() else { return false }
        let existing = Set(library.reports.map(\.id))
        await sync()
        return library.reports.contains(where: { !$0.host.isEmpty && !existing.contains($0.id) })
    }

    static func run(hosts: Hosts, library: Library) async {
        schedule()
        guard enabled else { return }
        let received = await receivedNewReports(in: library) { await hosts.sync(library) }
        guard received, !Task.isCancelled, enabled, alerts else { return }

        let center = UNUserNotificationCenter.current()
        let settings = await center.notificationSettings()
        guard settings.authorizationStatus == .authorized,
              !Task.isCancelled, enabled, alerts, UIApplication.shared.applicationState == .background else { return }
        let content = UNMutableNotificationContent()
        content.title = "Sidelit"
        content.body = "New reading is available offline."
        try? await center.add(UNNotificationRequest(identifier: identifier, content: content, trigger: nil))
    }

    static func stop() {
        UserDefaults.standard.set(false, forKey: enabledKey)
        UserDefaults.standard.set(false, forKey: alertsKey)
        schedule()
        UNUserNotificationCenter.current().removePendingNotificationRequests(withIdentifiers: [identifier])
    }
}

struct DeliverySettings: View {
    @AppStorage(InboxRefresh.enabledKey) private var refresh = false
    @AppStorage(InboxRefresh.alertsKey) private var alerts = false
    @State private var asking = false
    @State private var notice: String?

    var body: some View {
        Section {
            Toggle("Background refresh", isOn: $refresh)
                .onChange(of: refresh) {
                    notice = nil
                    if !refresh {
                        InboxRefresh.stop()
                    } else if !InboxRefresh.schedule() {
                        notice = "Background refresh is unavailable. Check Settings and Low Power Mode."
                    }
                }
            if refresh {
                Toggle("Notify after download", isOn: Binding(get: { alerts }, set: requestAlerts))
                    .disabled(asking)
            }
            if let notice { Text(notice).font(.footnote).foregroundStyle(.secondary) }
        } header: {
            Text("Delivery")
        } footer: {
            Text("iOS chooses when to check. Downloads need an unlocked device and Tailscale. Alerts hide the report and host. Open Sidelit to check at any time.")
        }
    }

    private func requestAlerts(_ enabled: Bool) {
        notice = nil
        let center = UNUserNotificationCenter.current()
        guard enabled else {
            alerts = false
            center.removePendingNotificationRequests(withIdentifiers: [InboxRefresh.identifier])
            return
        }
        asking = true
        Task {
            defer { asking = false }
            let allowed = try? await center.requestAuthorization(options: [.alert])
            guard refresh else { return }
            alerts = allowed == true
            if !alerts { notice = "Allow notifications for Sidelit in Settings." }
        }
    }
}

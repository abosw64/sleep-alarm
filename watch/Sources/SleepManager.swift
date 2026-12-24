import CoreMotion
import HealthKit
import UserNotifications
import WatchKit

final class SleepManager: NSObject, ObservableObject {
    enum Phase { case idle, starting, tracking, ringing }
    @Published var phase = Phase.idle
    @Published var message = ""
    @Published var target = Date()
    @Published var heartRate: Double?

    private let health = HKHealthStore(), motion = CMMotionManager(), backupID = "backup-alarm"
    private var session: HKWorkoutSession?, builder: HKLiveWorkoutBuilder?
    private var detector: Detector?, timer: Timer?, buzzer: Timer?
    private var peak: Double?, lastMagnitude: Double?, freshHeartRate: Double?

    func start(hour: Int, minute: Int, window: Int) {
        guard phase == .idle, HKHealthStore.isHealthDataAvailable() else { return }
        phase = .starting; message = ""
        let parts = DateComponents(hour: hour, minute: minute, second: 0)
        target = Calendar.current.nextDate(after: Date(), matching: parts, matchingPolicy: .nextTime)!
        let types: Set<HKObjectType> = [HKQuantityType.quantityType(forIdentifier: .heartRate)!]
        UNUserNotificationCenter.current().requestAuthorization(options: [.alert, .sound]) { allowed, _ in
            self.health.requestAuthorization(toShare: [HKObjectType.workoutType()], read: types) { _, _ in
                DispatchQueue.main.async { self.begin(window: window, backupAllowed: allowed) }
            }
        }
    }

    private func begin(window: Int, backupAllowed: Bool) {
        let config = HKWorkoutConfiguration()
        config.activityType = .mindAndBody; config.locationType = .indoor
        do {
            let s = try HKWorkoutSession(healthStore: health, configuration: config)
            let b = s.associatedWorkoutBuilder()
            b.dataSource = HKLiveWorkoutDataSource(healthStore: health, workoutConfiguration: config)
            s.delegate = self; b.delegate = self
            session = s; builder = b
            s.startActivity(with: Date())
            b.beginCollection(withStart: Date()) { _, _ in }
        } catch {
            phase = .idle; message = "Couldn't start: \(error.localizedDescription)"; return
        }
        detector = Detector(start: Date().timeIntervalSince1970, target: target.timeIntervalSince1970, windowMinutes: Double(window))
        message = backupAllowed ? "" : "Notifications are off, so there is no backup alert."
        scheduleBackup()
        motion.accelerometerUpdateInterval = 0.1
        motion.startAccelerometerUpdates(to: .main) { [weak self] data, _ in
            guard let self = self, let a = data?.acceleration else { return }
            let m = (a.x * a.x + a.y * a.y + a.z * a.z).squareRoot()
            if let last = self.lastMagnitude { self.peak = max(self.peak ?? 0, abs(m - last)) }
            self.lastMagnitude = m
        }
        timer = Timer.scheduledTimer(withTimeInterval: 1, repeats: true) { [weak self] _ in self?.tick() }
        phase = .tracking
    }

    /// Fires even if the app is closed overnight.
    private func scheduleBackup() {
        let content = UNMutableNotificationContent()
        content.title = "Wake up"; content.body = "This is your latest wake time."; content.sound = .default
        let trigger = UNTimeIntervalNotificationTrigger(timeInterval: max(1, target.timeIntervalSinceNow + 5), repeats: false)
        UNUserNotificationCenter.current().add(UNNotificationRequest(identifier: backupID, content: content, trigger: trigger))
    }

    private func tick() {
        guard phase == .tracking else { return }
        let now = Date().timeIntervalSince1970
        detector?.addSecond(now, motion: peak, heartRate: freshHeartRate)
        peak = nil; freshHeartRate = nil
        if let why = detector?.decide(now) { ring(why) }
    }

    private func ring(_ why: WakeReason) {
        phase = .ringing
        message = why == .light ? "You seemed to be sleeping lightly." : "This is your latest wake time."
        motion.stopAccelerometerUpdates()
        WKInterfaceDevice.current().play(.notification)
        buzzer = Timer.scheduledTimer(withTimeInterval: 1.5, repeats: true) { _ in WKInterfaceDevice.current().play(.notification) }
    }

    func stop() {
        timer?.invalidate(); buzzer?.invalidate(); motion.stopAccelerometerUpdates()
        UNUserNotificationCenter.current().removePendingNotificationRequests(withIdentifiers: [backupID])
        session?.end()
        if let b = builder { b.endCollection(withEnd: Date()) { _, _ in b.discardWorkout() } }
        session = nil; builder = nil; detector = nil; timer = nil; buzzer = nil
        peak = nil; lastMagnitude = nil; heartRate = nil; message = ""; phase = .idle
    }
}

extension SleepManager: HKWorkoutSessionDelegate, HKLiveWorkoutBuilderDelegate {
    func workoutSession(_ s: HKWorkoutSession, didChangeTo to: HKWorkoutSessionState, from: HKWorkoutSessionState, date: Date) {
        if to == .ended { interrupted(s) }
    }
    func workoutSession(_ s: HKWorkoutSession, didFailWithError error: Error) { interrupted(s) }
    private func interrupted(_ s: HKWorkoutSession) {
        DispatchQueue.main.async {
            guard self.session === s, self.phase == .tracking else { return }
            self.message = "Tracking was interrupted. Only the backup alert is certain."
        }
    }
    func workoutBuilderDidCollectEvent(_ b: HKLiveWorkoutBuilder) {}
    func workoutBuilder(_ b: HKLiveWorkoutBuilder, didCollectDataOf types: Set<HKSampleType>) {
        let type = HKQuantityType.quantityType(forIdentifier: .heartRate)!
        guard types.contains(type), let q = b.statistics(for: type)?.mostRecentQuantity() else { return }
        let bpm = q.doubleValue(for: HKUnit.count().unitDivided(by: .minute()))
        DispatchQueue.main.async { self.heartRate = bpm; self.freshHeartRate = bpm }
    }
}

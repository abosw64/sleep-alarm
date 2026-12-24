import Foundation

enum WakeReason: String { case light, target }

/// Estimates light sleep from wrist motion and heart rate. Times are seconds (Double: Int is 32-bit on Series 3).
struct Detector {
    struct Epoch { let time: Double; let activity: Double; let heartRate: Double? }
    static let epochLength = 30.0
    let start: Double, target: Double, window: Double
    private(set) var epochs: [Epoch] = []
    private(set) var onset: Double?
    private(set) var isLight = false
    private var epochStart: Double?, active = 0.0, seconds = 0.0, heartRates: [Double] = []

    init(start: Double, target: Double, windowMinutes: Double) {
        self.start = start; self.target = target; window = windowMinutes * 60
    }

    static func median(_ v: [Double]) -> Double { v.isEmpty ? 0 : v.sorted()[v.count / 2] }
    static func mean(_ v: [Double]) -> Double { v.isEmpty ? 0 : v.reduce(0, +) / Double(v.count) }

    /// Call about once per second. `motion` is peak movement in g, nil if the sensor gave nothing.
    mutating func addSecond(_ t: Double, motion: Double?, heartRate: Double?) {
        if epochStart == nil { epochStart = t }
        if let motion = motion { seconds += 1; if motion > 0.04 { active += 1 } }
        if let heartRate = heartRate { heartRates.append(heartRate) }
        guard t - epochStart! >= Self.epochLength else { return }
        if seconds >= 15 {
            epochs.append(Epoch(time: t, activity: active / seconds, heartRate: heartRates.isEmpty ? nil : Self.mean(heartRates)))
            updateOnset(t)
        }
        isLight = estimateLight(t)
        epochStart = t; active = 0; seconds = 0; heartRates = []
    }

    private mutating func updateOnset(_ t: Double) {
        guard onset == nil else { return }
        let last = epochs.suffix(20)
        if last.count == 20, t - last.first!.time < 720, Self.mean(last.map(\.activity)) < 0.05 { onset = last.first!.time }
        else if t - start >= 2700 { onset = t }
    }

    private func estimateLight(_ now: Double) -> Bool {
        guard let onset = onset else { return false }
        let base = epochs.filter { $0.time >= onset && $0.time < now - 300 }
        let recent = epochs.filter { $0.time >= now - 300 }
        guard base.count >= 40, recent.count >= 6 else { return false }
        let usual = Self.median(base.map(\.activity)), level = Self.mean(recent.map(\.activity))
        let phase = ((now - onset) / 60).truncatingRemainder(dividingBy: 90)
        let k = now - onset > 3600 && (phase < 15 || phase > 75) ? 0.7 : 1.0 // weak cycle hint
        let moving = level > usual + 0.05 * k && recent.filter { $0.activity > usual + 0.08 * k }.count >= 2
        let baseHR = base.compactMap(\.heartRate), recentHR = recent.compactMap(\.heartRate)
        let raised = baseHR.count >= 20 && recentHR.count >= 3 && Self.mean(recentHR) > Self.median(baseHR) + 4
        return moving || (raised && level > usual + 0.02 * k)
    }

    func decide(_ now: Double) -> WakeReason? {
        if now >= target { return .target }
        return now >= target - window && isLight ? .light : nil
    }
}

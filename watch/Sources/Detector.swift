import Foundation

enum WakeReason: String { case light, target }

/// Estimates light sleep from wrist motion. Heart rate is only recorded. Times are seconds (Double: Int is 32-bit on Series 3).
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
        // Settings checked against lab-scored nights (see README). A 90-minute cycle rule and a
        // heart rate trigger did not improve results there, so neither is used.
        return level > usual + 0.05 && recent.contains { $0.activity > usual + 0.08 }
    }

    func decide(_ now: Double) -> WakeReason? {
        if now >= target { return .target }
        return now >= target - window && isLight ? .light : nil
    }
}

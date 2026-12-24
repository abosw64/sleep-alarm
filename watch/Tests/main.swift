import Foundation

func night(motion: (Double, Int) -> Double?, hr: (Double) -> Double? = { _ in 55 }, window: Double = 45) -> (WakeReason?, Double) {
    var d = Detector(start: 0, target: 28800, windowMinutes: window)
    for s in 0...28860 {
        let t = Double(s)
        d.addSecond(t, motion: motion(t / 60, s), heartRate: s % 5 == 0 ? hr(t / 60) : nil)
        if let why = d.decide(t) { return (why, t / 60) }
    }
    return (nil, -1)
}
var failed = 0
func check(_ name: String, _ ok: Bool, _ got: Any) { print(ok ? "ok  " : "FAIL", name, got); if !ok { failed += 1 } }
let stir = { (s: Int) in s % 6 == 0 ? 0.2 : 0.005 }

var r = night(motion: { _, _ in 0.005 }); check("still night rings at target", r.0 == .target && r.1 == 480, r)
r = night(motion: { m, s in m > 450 ? stir(s) : 0.005 }); check("stirring in window rings early", r.0 == .light && r.1 > 450 && r.1 < 460, r)
r = night(motion: { m, s in m > 300 && m < 420 ? stir(s) : 0.005 }); check("stirring before window is ignored", r.0 == .target, r)
r = night(motion: { _, s in s == 455 * 60 ? 1 : 0.005 }); check("single twitch is ignored", r.0 == .target, r)
r = night(motion: { _, _ in nil }); check("no motion sensor still rings", r.0 == .target && r.1 == 480, r)
r = night(motion: { m, s in m > 440 ? stir(s) : 0.005 }, window: 20); check("shorter window respected", r.1 >= 460, r)
r = night(motion: { m, s in m > 445 && s % 25 == 0 ? 0.2 : 0.005 }, hr: { $0 > 445 ? 64 : 55 }); check("raised heart rate plus slight motion is ignored", r.0 == .target, r)
r = night(motion: { _, _ in 0.005 }, hr: { $0 > 445 ? 64 : 55 }); check("heart rate alone is ignored", r.0 == .target, r)
exit(failed == 0 ? 0 : 1)

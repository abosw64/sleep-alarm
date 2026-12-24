import SwiftUI

@main
struct SleepAlarmApp: App {
    @StateObject private var manager = SleepManager()
    var body: some Scene { WindowGroup { ContentView().environmentObject(manager) } }
}

struct ContentView: View {
    @EnvironmentObject var manager: SleepManager
    @AppStorage("hour") private var hour = 7
    @AppStorage("minute") private var minute = 0
    @AppStorage("window") private var window = 45

    var body: some View {
        switch manager.phase {
        case .idle, .starting: setup
        case .tracking: tracking
        case .ringing: ringing
        }
    }

    private var setup: some View {
        ScrollView {
            Text("Wake me by").font(.headline)
            HStack {
                Picker("Hour", selection: $hour) { ForEach(0..<24, id: \.self) { Text(String(format: "%02d", $0)).tag($0) } }
                Picker("Minute", selection: $minute) { ForEach(0..<60, id: \.self) { Text(String(format: "%02d", $0)).tag($0) } }
            }.frame(height: 80)
            Picker("Window", selection: $window) { ForEach([20, 30, 45], id: \.self) { Text("\($0) min").tag($0) } }.frame(height: 60)
            Button("Start") { manager.start(hour: hour, minute: minute, window: window) }.disabled(manager.phase == .starting)
            if !manager.message.isEmpty { Text(manager.message).font(.footnote) }
        }
    }

    private var tracking: some View {
        VStack(spacing: 8) {
            Text("Alarm by")
            Text(manager.target, style: .time).font(.title2)
            if let bpm = manager.heartRate { Text("\(Int(bpm)) bpm").foregroundColor(.secondary) }
            if !manager.message.isEmpty { Text(manager.message).font(.footnote) }
            Text("Hold to end").padding().onLongPressGesture(minimumDuration: 1.2) { manager.stop() }
        }
    }

    private var ringing: some View {
        VStack(spacing: 10) {
            Text(Date(), style: .time).font(.title)
            Text(manager.message).font(.footnote).multilineTextAlignment(.center)
            Text("Hold to stop").padding().background(Color.orange).foregroundColor(.black).cornerRadius(12)
                .onLongPressGesture(minimumDuration: 1.2) { manager.stop() }
        }
    }
}

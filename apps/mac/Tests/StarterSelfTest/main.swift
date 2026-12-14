import Foundation
nonisolated(unsafe) var failed = 0
func check(_ ok: Bool, _ what: String) { if ok { print("ok   \(what)") } else { print("FAIL \(what)"); failed += 1 } }
let gym = StarterLogic.asks(name: "gym", job: "keeps your gym routine: plans workouts, tracks progress", isHelper: false)
check(gym.count == 4 && gym[0].contains("workouts"), "a gym buddy gets gym asks")
check(!gym.contains { $0.lowercased().contains("branch") || $0.lowercased().contains("tests") }, "a gym buddy gets no code asks")
check(StarterLogic.asks(name: "Rust helper", job: "reviews my code and runs tests", isHelper: false)[1].contains("tests"), "a code buddy gets code asks")
check(StarterLogic.asks(name: "chef", job: "plans meals", isHelper: false)[0].contains("meals"), "a meal buddy gets meal asks")
let none = StarterLogic.asks(name: "zorp", job: "", isHelper: false)
check(none.count == 4 && none[0] == "What can you help me with?", "an unknown buddy gets general asks")
check(StarterLogic.asks(name: "gym", job: "gym", isHelper: true)[0] == "Help me plan my week", "the helper gets the general jobs")
check(StarterLogic.greeting(name: "gym") == "Hi! I'm gym. Hand me one real job and I'll get it done.", "greeting names the buddy")
check(StarterLogic.devTitle == "what should we build?" && StarterLogic.devAsks.map(\.label) == ["Add tests where missing", "Explain this repo", "Fix the failing build"], "a coding chat asks what to build and offers exactly three jobs")
check(StarterLogic.devAsks.allSatisfy { $0.prompt.count > $0.label.count && !$0.prompt.lowercased().contains("buddy") }, "each chip sends a full prompt, not the label")
exit(failed == 0 ? 0 : 1)

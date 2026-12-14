import Foundation

/// What a new chat offers to start with. The first buddy (the helper) gets general jobs; every other buddy gets asks that fit what it is for,
/// read from its job line and name. Pressing one sends it, so these are written as things you would say. No UI in here, so the self-test
/// can compile this file alone.
enum StarterLogic {
    struct Topic { let words: [String]; let asks: [String] }

    /// The first words that match win, so more specific topics come first.
    static let topics: [Topic] = [
        Topic(words: ["gym", "workout", "fitness", "exercise", "training", "yoga", "marathon", "cardio", "lifting"],
              asks: ["Plan my workouts for this week", "Log today's session", "Give me a 20 minute workout with no equipment", "Remind me to train every other day"]),
        Topic(words: ["diet", "meal", "nutrition", "recipe", "cook", "food"],
              asks: ["Plan my meals for the week", "Make a shopping list from that plan", "Suggest a quick dinner with what is in my fridge", "Track what I ate today"]),
        Topic(words: ["budget", "finance", "money", "expense", "invoice", "tax", "invest"],
              asks: ["Summarise my spending this month", "Set up a monthly budget with me", "Remind me when a bill is due", "Explain where I can save"]),
        Topic(words: ["write", "writer", "blog", "post", "content", "copy", "email", "newsletter"],
              asks: ["Draft a post about something I did this week", "Tighten a piece of writing I paste in", "Give me five headline ideas", "Plan a week of content"]),
        Topic(words: ["research", "study", "read", "learn", "paper", "tutor"],
              asks: ["Research a topic for me and give me the short version", "Make a study plan for this week", "Quiz me on something I am learning", "Summarise an article I paste in"]),
        Topic(words: ["travel", "trip", "flight", "holiday", "itinerary"],
              asks: ["Plan a weekend trip", "Find the best time to fly somewhere", "Build an itinerary for a city", "Make a packing list"]),
        Topic(words: ["code", "dev", "build", "bug", "test", "review", "repo", "engineer", "programming"],
              asks: ["Plan the change before editing", "Run the tests and fix what fails", "Explain what this branch changes", "Review my uncommitted changes"]),
        Topic(words: ["design", "ui", "brand", "figma"],
              asks: ["Critique a screen I describe", "Suggest a colour palette for my project", "List what is inconsistent in my UI", "Write the copy for a landing page"]),
        Topic(words: ["plan", "schedule", "calendar", "task", "organi", "assistant", "chief", "helper", "route"],
              asks: ["Help me plan my week", "Watch a price for me", "Research something for me", "Set up a bot for something I do every week"]),
    ]

    /// Asks for a first chat with `name`, who is for `job`. Four at most; always something, never code prompts for a buddy that is not about code.
    static func asks(name: String, job: String, isHelper: Bool) -> [String] {
        if isHelper { return ["Help me plan my week", "Watch a price for me", "Research something for me", "Set up a bot for something I do every week"] }
        let text = (name + " " + job).lowercased()
        if let t = topics.first(where: { topic in topic.words.contains { text.contains($0) } }) { return t.asks }
        return ["What can you help me with?", "Tell me how you work", "Set up a routine with me", "What do you need to know about me?"]
    }

    /// The buddy's one opening line: who it is and that it wants one real job. Its job line lives in its profile, not in a sentence made up from it.
    static func greeting(name: String) -> String { "Hi! I'm \(name). Hand me one real job and I'll get it done." }

    /// The empty state of a coding chat (a workspace): a plain question and three jobs most repositories have. Never the buddy's own greeting.
    static let devTitle = "what should we build?"
    struct DevAsk: Equatable { let label: String; let prompt: String }
    static let devAsks: [DevAsk] = [
        DevAsk(label: "Add tests where missing", prompt: "Find the parts of this repo that have no tests, add tests for the most important ones, and run them."),
        DevAsk(label: "Explain this repo", prompt: "Explain this repo to me: what it does, how it is laid out, and where to start reading."),
        DevAsk(label: "Fix the failing build", prompt: "Run the build and the tests, and fix whatever fails. Tell me what you changed."),
    ]
}

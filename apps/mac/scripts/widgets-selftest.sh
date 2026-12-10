#!/bin/bash
# Build and run the widget grid, pages and hover self-test (ADR 0023): pure logic, no UI.
set -euo pipefail
cd "$(dirname "$0")/.."
out="$(mktemp -d)/widgets-selftest"
swiftc -O -swift-version 6 Sources/Belay/Notch/WidgetLayout.swift Sources/Belay/Notch/HoverLogic.swift Sources/Belay/Notch/ClockLogic.swift Sources/Belay/Notch/StopwatchLogic.swift Sources/Belay/Notch/NotesLogic.swift Sources/Belay/Notch/WeatherLogic.swift Sources/Belay/Notch/CalendarLogic.swift Sources/Belay/Notch/SystemStatsLogic.swift Sources/Belay/Notch/KeepAwakeLogic.swift Sources/Belay/Notch/MoonLogic.swift Sources/Belay/Notch/RollLogic.swift Sources/Belay/Notch/BuddyLogic.swift Sources/Belay/BaseCamp/DiffLogic.swift Sources/Belay/BaseCamp/DiffSplit.swift Sources/Belay/BaseCamp/GitFlowModels.swift Sources/Belay/BaseCamp/AgentsLogic.swift Sources/Belay/MacBridge/SessionsLogic.swift Sources/Belay/BaseCamp/RaceLogic.swift Sources/Belay/BaseCamp/UsageLogic.swift Sources/Belay/Design/ContrastLogic.swift Sources/Belay/MacBridge/NotifyModels.swift Tests/WidgetsSelfTest/main.swift -o "$out"
"$out"

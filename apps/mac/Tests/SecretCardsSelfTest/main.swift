import Foundation

nonisolated(unsafe) var failed = 0
func check(_ ok: Bool, _ what: String) { if ok { print("ok    \(what)") } else { print("FAIL  \(what)"); failed += 1 } }

check(SecretCardLogic.host(of: "https://accounts.example.com/login?x=1") == "accounts.example.com", "the sign-in host is shown, not the whole address")
check(SecretCardLogic.host(of: nil) == "the site" && SecretCardLogic.host(of: "not a url") == "the site", "no address reads calmly")
check(!SecretCardLogic.canSave("") && !SecretCardLogic.canSave("  \n ") && SecretCardLogic.canSave("sk-123"), "Save needs a real value")
check(SecretCardLogic.footnote(site: nil, replaces: false) == "Goes into your Vault, encrypted on this Mac. The agent never sees it.", "plain footnote")
check(SecretCardLogic.footnote(site: "github.com", replaces: true).contains("Only for github.com.") && SecretCardLogic.footnote(site: "github.com", replaces: true).contains("Replaces the saved item"), "site and replace are said")
check(SecretCardLogic.signInNote("example.com").contains("example.com") && SecretCardLogic.signInNote("example.com").contains("does not see"), "sign-in note says the agent does not see")
check(VaultRowText.detail(site: "github.com", username: "me", reference: false) == "github.com \u{00B7} me", "login row")
check(VaultRowText.detail(site: "", username: "", reference: false) == "Secret, not tied to a website", "plain secret row")
check(VaultRowText.detail(site: "github.com", username: "", reference: true) == "github.com \u{00B7} 1Password reference", "reference row")

print(failed == 0 ? "secret cards self-test: PASS" : "secret cards self-test: \(failed) FAILED")
exit(failed == 0 ? 0 : 1)

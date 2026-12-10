import Foundation

// The page scripts behind an agent's pane commands (B-094). Pure strings and rules, no WebKit and no app types, so a self-test can run
// them in a headless web view (scripts/pane-selftest.sh). Everything an agent can pass in (a selector, text) is JSON-encoded into the
// script as a literal, never spliced in as code. What the page returns is data for belayd to mark untrusted (ADR 0011).

enum PaneScripts {
    /// A Swift string as a JavaScript string literal.
    static func lit(_ s: String?) -> String {
        guard let s, let d = try? JSONSerialization.data(withJSONObject: [s], options: []), let t = String(data: d, encoding: .utf8) else { return "null" }
        return String(t.dropFirst().dropLast())
    }

    /// Shared helpers every script starts with: find an element, and decide whether a field is a secret one.
    static let prelude = """
    const isSecret = (e) => { if (!e) return false; const t = (e.getAttribute('type') || '').toLowerCase(), a = (e.getAttribute('autocomplete') || '').toLowerCase(); return t === 'password' || /current-password|new-password|cc-number|cc-csc/.test(a); };
    const label = (e) => ((e.innerText || e.value || e.getAttribute('aria-label') || e.getAttribute('placeholder') || '').trim().slice(0, 40));
    const find = (sel, txt) => {
      if (sel) { try { return document.querySelector(sel); } catch (_) { return null; } }
      if (!txt) return null;
      const all = [...document.querySelectorAll('a,button,input[type=submit],input[type=button],[role=button],[role=link],summary,label')];
      const lc = txt.toLowerCase();
      return all.find(e => (e.innerText || e.value || '').trim().toLowerCase() === lc) || all.find(e => (e.innerText || e.value || '').toLowerCase().includes(lc)) || null;
    };
    const flash = (e) => { try { const o = e.style.outline, f = e.style.outlineOffset; e.style.outline = '2px solid #7aa2ff'; e.style.outlineOffset = '2px'; setTimeout(() => { e.style.outline = o; e.style.outlineOffset = f; }, 700); } catch (_) {} };
    """

    /// The page as text with its links. Capped so one read never floods the agent.
    static let read = """
    (() => {
      const links = [...document.querySelectorAll('a[href]')].slice(0, 40).map(a => ((a.innerText || '').trim().slice(0, 60) + ' -> ' + a.href)).filter(l => !l.startsWith(' ->'));
      const body = (document.body ? document.body.innerText : '').slice(0, 20000);
      return { ok: true, url: location.href, title: document.title, text: body + (links.length ? '\\n\\nLinks:\\n' + links.join('\\n') : '') };
    })()
    """

    static func click(selector: String?, text: String?, x: Double?, y: Double?) -> String {
        """
        (() => {
          \(prelude)
          let el = null;
          const px = \(x.map { String($0) } ?? "null"), py = \(y.map { String($0) } ?? "null");
          if (px !== null && py !== null) el = document.elementFromPoint(px, py);
          else el = find(\(lit(selector)), \(lit(text)));
          if (!el) return { ok: false, error: 'Nothing on the page matches that.' };
          if (el.disabled) return { ok: false, error: 'That control is disabled.' };
          el.scrollIntoView({ block: 'center', inline: 'center' });
          flash(el);
          if (el.focus) el.focus({ preventScroll: true });
          const r = el.getBoundingClientRect(), o = { bubbles: true, cancelable: true, view: window, clientX: r.left + r.width / 2, clientY: r.top + r.height / 2 };
          for (const t of ['pointerdown', 'mousedown', 'pointerup', 'mouseup']) el.dispatchEvent(new MouseEvent(t, o));
          el.click();
          return { ok: true, text: 'Clicked ' + el.tagName.toLowerCase() + (label(el) ? ' "' + label(el) + '"' : '') + '.', url: location.href };
        })()
        """
    }

    private static let pressEnter = """
    const ev = (t) => new KeyboardEvent(t, { key: 'Enter', code: 'Enter', keyCode: 13, which: 13, bubbles: true, cancelable: true });
    const go = el.dispatchEvent(ev('keydown')); el.dispatchEvent(ev('keypress')); el.dispatchEvent(ev('keyup'));
    if (go && el.form) { if (el.form.requestSubmit) el.form.requestSubmit(); else el.form.submit(); }
    """

    /// Typing replaces the field's content, like selecting it first. A password (or card number) field is refused: nothing is typed.
    static func type(selector: String?, text: String, submit: Bool) -> String {
        """
        (() => {
          \(prelude)
          const sel = \(lit(selector));
          const el = sel ? find(sel, null) : document.activeElement;
          if (!el || el === document.body) return { ok: false, error: sel ? 'No field matches that selector.' : 'Nothing is focused. Give a selector.' };
          if (isSecret(el)) return { ok: false, refused: 'password' };
          el.scrollIntoView({ block: 'center' });
          flash(el);
          el.focus({ preventScroll: true });
          const v = \(lit(text));
          if (el.isContentEditable) { document.execCommand('selectAll', false); document.execCommand('insertText', false, v); }
          else if ('value' in el) {
            const proto = el instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : el instanceof HTMLSelectElement ? HTMLSelectElement.prototype : HTMLInputElement.prototype;
            const set = Object.getOwnPropertyDescriptor(proto, 'value');
            if (set && set.set) set.set.call(el, v); else el.value = v;
            el.dispatchEvent(new InputEvent('input', { bubbles: true, data: v, inputType: 'insertText' }));
            el.dispatchEvent(new Event('change', { bubbles: true }));
          } else return { ok: false, error: 'That is not a field you can type into.' };
          \(submit ? pressEnter : "")
          return { ok: true, text: 'Typed.' };
        })()
        """
    }

    /// Only web pages ever load in the pane: never file:, javascript:, data: or custom schemes.
    static func allowed(_ url: URL?) -> Bool {
        guard let s = url?.scheme?.lowercased() else { return false }
        return s == "http" || s == "https"
    }
    /// What the pane may navigate to by itself during a page's own redirects: web pages and the blank page.
    static func allowedNavigation(_ url: URL?) -> Bool {
        guard let s = url?.scheme?.lowercased() else { return false }
        return s == "http" || s == "https" || s == "about"
    }
}

# Smart Regex Email Finder

Find, highlight, copy, and export email addresses or custom regex matches on any webpage or local HTML file. Smart Regex Email Finder is a Tampermonkey userscript by **[Saint](https://github.com/saintordevil)** with wildcard masks, a cancellable regex worker, CSV export, and a resizable dark/light panel.

**[Install userscript](https://github.com/saintordevil/smart-regex-email-finder/raw/master/smart-regex-email-finder.user.js)** · **[Start here](#start-here)** · **[Previews](#previews)** · **[Patterns and shortcuts](#patterns-and-shortcuts)**

## Start here

### Manual install

1. Install the **[Tampermonkey](https://www.tampermonkey.net/)** browser extension. On Chrome-based browsers, enable **[Allow User Scripts or Developer Mode](https://www.tampermonkey.net/faq.php?q=Q209)** in extension settings if Tampermonkey prompts you.
2. Open the **[raw userscript](https://github.com/saintordevil/smart-regex-email-finder/raw/master/smart-regex-email-finder.user.js)** and click **Install** (or **Update** if replacing an older version).
3. Open any webpage and press `Ctrl+X` (`Cmd+X` on macOS), or choose **Open Regex Email Finder** from the Tampermonkey menu. Type a pattern like `%@example.com` and press `Enter` to highlight and list matches.

<details>
<summary><strong>Paste-install and local HTML file access</strong></summary>

To install by pasting instead of opening the raw link: open Tampermonkey, choose **Create a new script**, replace the template with the contents of [`smart-regex-email-finder.user.js`](smart-regex-email-finder.user.js), and save with `Ctrl+S`.

To search local `file:///` HTML pages in Chromium-based browsers, open Tampermonkey's extension details, enable **Allow access to file URLs**, and reload the page. See Tampermonkey's [local file access FAQ](https://www.tampermonkey.net/faq.php?q=Q204) for other browsers.

</details>

### Install with an AI agent

Paste this prompt into any AI coding or browser assistant:

```text
Help me install the Smart Regex Email Finder Tampermonkey userscript from https://github.com/saintordevil/smart-regex-email-finder/raw/master/smart-regex-email-finder.user.js in my browser. Check that Tampermonkey is installed (and User Scripts or Developer Mode is enabled if needed), walk me through confirming the install, and verify it opens with Ctrl+X (or Cmd+X on macOS).
```

## Previews

Actual tool UI captured on synthetic demo pages. Click any preview to open it at full size.

<table align="center" width="100%">
<tr><th width="50%">Email wildcard search (dark theme)</th><th width="50%">Anchored regex search (light theme)</th></tr>
<tr><td width="50%" align="center" valign="top"><a href="docs/screenshots/email-search.gif"><img src="docs/screenshots/email-search.gif" width="100%" alt="Animated preview of email wildcard search in dark theme"></a></td><td width="50%" align="center" valign="top"><a href="docs/screenshots/regex-search.gif"><img src="docs/screenshots/regex-search.gif" width="100%" alt="Animated preview of anchored regex search in light theme"></a></td></tr>
<tr><td width="50%" valign="top">Press <code>Ctrl+X</code>, enter <code>%@example.com</code>, and press <code>Enter</code> to highlight matching addresses on the page, recover split inline text, and click any result to copy.</td><td width="50%" valign="top">Switch to <strong>Light</strong> theme and <strong>Mode: Regex</strong>, run <code>^ERROR.*</code> to highlight complete matching lines, step through hits, and copy all results at once.</td></tr>
</table>

<table align="center" width="100%">
<tr><th width="50%">Email mode panel</th><th width="50%">Regex mode panel</th></tr>
<tr><td width="50%" align="center" valign="top"><a href="docs/screenshots/email-dark.png"><img src="docs/screenshots/email-dark.png" width="100%" alt="Email wildcard search results in dark theme"></a></td><td width="50%" align="center" valign="top"><a href="docs/screenshots/regex-light.png"><img src="docs/screenshots/regex-light.png" width="100%" alt="Regex search results in light theme"></a></td></tr>
<tr><td width="50%" valign="top">Deduplicated lowercase addresses with occurrence counts, virtualized scrolling, and quick highlight navigation.</td><td width="50%" valign="top">Full-line start-anchored matches with preserved casing, one-click copy, and quoted CSV export.</td></tr>
</table>

## Patterns and shortcuts

- **Open/close**: Press `Ctrl+X` (`Cmd+X` on macOS) outside text fields, or press `Escape` inside the panel.
- **Email mode**: Use `%` for zero or more characters (`%@example.com`, `admin%`), `*` for exactly one character (`j***@example.com`), or only stars for an exact full-address length (`*****************` matches a 17-character address).
- **Regex mode**: Click **Mode: Email** to switch to **Mode: Regex**. Enter patterns without `/` delimiters (`gmi` flags are applied automatically). Start-anchored patterns like `^ERROR.*` or `^pa` return the complete matching line or field.
- **Copy/export**: Click any row to copy one result, click **Copy All** for all unique matches, or click **CSV** to download `matches.csv`.

<details>
<summary><strong>Wildcard and regex examples</strong></summary>

| Mode | Pattern | Matches |
|---|---|---|
| Email | `john%@example.com` | `john@example.com`, `john.doe@example.com` |
| Email | `j***@example.com` | `john@example.com` (not `johnson@example.com`) |
| Email | `c*****%@example.com` | Six-character or longer local parts starting with `c` |
| Email | `*****************` | Any complete email of exactly 17 characters, including `@` and dots |
| Email | `admin%` | Local parts starting with `admin` across any domain |
| Regex | `^pa` | Complete lines/fields beginning with `pa` |
| Regex | `^j$` | Lines/fields containing exactly `j` (case-insensitive) |
| Regex | `\d{3}-\d{4}` | Phone fragments such as `555-1234` |
| Regex | `https?://\S+` | HTTP/HTTPS URLs |

Wildcards allow `a-z`, `0-9`, `.`, `_`, `+`, and `-` in the local part, and `a-z`, `0-9`, `.`, and `-` in the domain. Adjacent `%` and `*` runs collapse to a single minimum-length wildcard (for example, `%***%` requires at least 3 characters).

</details>

<details>
<summary><strong>Controls, behavior, and technical details</strong></summary>

- **Panel controls**: **Find** (turns into **Cancel** during regex runs), **Copy All**, **CSV**, **Clear**, **Light/Dark**, previous/next highlight buttons, and a top-left resize handle (draggable or adjustable with arrow keys; hold `Shift` for larger steps, `Home` to reset to 480x340).
- **Isolation and highlighting**: Runs at `document-start` in the top frame inside a Shadow DOM host. Highlights use the CSS Custom Highlight API with a `<mark>` fallback, capped at 5,000 fragments without truncating extracted results. The result list renders a 200-row virtual window.
- **Regex safety limits**: Simple literal anchored patterns (`^text`, `^text$`, `^text.*`) run in cancellable batches without a worker. Complex regexes run in a terminable Web Worker capped at 3,000 ms, 25,000,000 characters, and 250,000 nonempty matches.
- **Storage and export**: Stores panel size (`srfe-settings-v6`) and theme (`srfe-theme-v1`) per origin in `localStorage`. `matches.csv` uses `Email,Occurrences` or `Match,Occurrences` headers, quotes cells, and prefixes leading `=`, `+`, `-`, `@`, tab, or CR characters with an apostrophe.
- **Metadata**: v6.6.0, matches `*://*/*` and `file:///*`, grants `GM_setClipboard`, `GM_addStyle`, and `GM_registerMenuCommand`. Searches page-body text only (skips input values, iframes, and other shadow roots).

</details>

## Author and license

Created by **[Saint](https://github.com/saintordevil)**. Released under the [MIT License](LICENSE).

# Smart Regex Email Finder

High-performance Tampermonkey search panel for finding, highlighting, copying, and exporting email addresses or custom regex matches from webpages and local HTML pages.

Smart Regex Email Finder builds a searchable text map for each search, then projects matches back onto the page for highlighting. It supports email wildcard searches, full regex mode with a cancellable safety worker, copy workflows, CSV export, and a resizable dark/light panel.

## Screenshots

Actual tool UI using synthetic example data. Click either image to view it at full size.

| Email search, dark theme | Regex search, light theme |
|---|---|
| [![Email wildcard search in the dark theme](docs/screenshots/email-dark.png)](docs/screenshots/email-dark.png) | [![Regex search in the light theme](docs/screenshots/regex-light.png)](docs/screenshots/regex-light.png) |

## Core Behavior

| Feature | What it does | How |
|---|---|---|
| **Email Wildcards** | Finds email addresses with simple masks | Each `*` matches exactly one allowed character; `%` matches zero or more |
| **Regex Mode** | Finds arbitrary text patterns | Uses JavaScript regex with `gmi` flags in a cancellable Web Worker |
| **Line Anchors** | Lets regex patterns match page lines | Builds a flat page text representation with inserted line breaks |
| **Inline Email Matching** | Recovers addresses split across inline elements | Combines text segments without double-counting overlapping node matches |
| **Page Highlights** | Highlights matches directly on the page in blue | Uses the CSS Custom Highlight API with a `<mark>` fallback |
| **Result List** | Shows deduplicated matches and occurrence counts | Uses a sliding window of up to 200 result rows |
| **Copy Workflows** | Copies one match or all matches | Uses click-to-copy, keyboard activation, and **Copy All** |
| **CSV Export** | Downloads matches with counts | Saves `matches.csv` with quoted text cells and mode-specific headers |
| **Persistent Panel** | Remembers panel dimensions and theme | Stores size and dark/light preference in the page's `localStorage` |
| **Local HTML** | Searches HTML files opened in the browser | Includes `file:///*` matching where the browser and manager allow file access |

## Modes

| Mode | Best for | Pattern behavior |
|---|---|---|
| **Email** | Fast email discovery | Converts `%` and `*` masks into email regexes; returns lowercase, deduplicated addresses |
| **Regex** | Custom page searches | Runs case-insensitive JavaScript patterns with multiline support; preserves matched text casing |

## Wildcard Reference

| Symbol | Meaning | Example |
|---|---|---|
| `%` | Zero or more allowed characters | `john%@example.com` matches `john@example.com` and `john.doe@example.com` |
| `*` | Exactly one allowed character | `john*@example.com` matches `john1@example.com`, but not `john@example.com` or `john.doe@example.com` |
| `***` | Exactly three allowed characters | `j***@example.com` matches `john@example.com`, but not `johnson@example.com` |
| Only stars | Exact length of the complete email, including `@`, dots, and supported symbols | `*****************` (17 stars) matches `test123@gmail.com` |
| `%***%` | Adjacent wildcards form one run with a minimum of three characters | `team%***%@example.com` matches `team.ops@example.com` |
| `@` | Splits local and domain parts | `%@outlook.%` matches Outlook addresses |
| No `@`, other than only stars | Searches the local part across all domains | `admin%` matches local parts beginning with `admin` across domains |

Masks made entirely of stars search the complete address. Every character counts, including `@`, `.`, `+`, `_`, and `-`. For example, `test123@gmail.com` is 17 characters and matches 17 stars; `test1234@gmail.com` is 18 characters and matches 18 stars. Shorter or longer addresses are excluded.

With an explicit domain, stars still count exactly within each part: `c*****@example.com` matches `cinder@example.com`, but not a shorter or longer local part. Add `%` explicitly to allow extra characters, as in `c*****%@example.com`. To require an exact local-part length across domains, use a mask such as `*****@%`.

Domain prefixes are preserved: `%@example%` matches addresses at `example.com` or `example.org` while retaining the literal `example` prefix. Wildcards use `a-z`, `0-9`, `.`, `_`, `+`, and `-` in the local part, and `a-z`, `0-9`, `.`, and `-` in the domain.

## Regex Examples

| Pattern | What it finds |
|---|---|
| `^error.*` | Lines starting with `error`, ignoring case |
| `\d{3}-\d{4}` | Phone number fragments such as `555-1234` |
| `https?://\S+` | URLs |
| `error.*fail` | Lines containing `error` followed by `fail` |
| `^[a-z]{2,}$` | Lines containing only two or more letters, ignoring case |

Enter the pattern itself, without surrounding `/` delimiters. The script supplies the `gmi` flags.

## Requirements

- A browser with [Tampermonkey](https://www.tampermonkey.net/)
- A webpage matching `*://*/*`, or a local HTML page matching `file:///*` where supported
- Tampermonkey grants for clipboard, style injection, and menu command registration
- A working Web Worker for regex mode; blocked workers produce an error in the panel
- On Chrome-based browsers, enable [Allow User Scripts or Developer Mode](https://www.tampermonkey.net/faq.php?q=Q209) as required by Tampermonkey

## Install

1. Install [Tampermonkey](https://www.tampermonkey.net/) for your browser.
2. Open the raw userscript:

```text
https://github.com/saintordevil/smart-regex-email-finder/raw/master/smart-regex-email-finder.user.js
```

3. Confirm **Install** in the Tampermonkey editor, or confirm the update when replacing an existing installation.

To install manually:

1. Open Tampermonkey > **Create a new script**.
2. Delete the template contents.
3. Paste the contents of `smart-regex-email-finder.user.js`.
4. Save with `Ctrl+S`.

To use local HTML files in Chrome or another supported Chromium-based browser, open Tampermonkey's extension details and enable **Allow access to file URLs**, then reopen or reload the HTML page. See Tampermonkey's [local file access instructions](https://www.tampermonkey.net/faq.php?q=Q204) for browser-specific support and permissions.

## Usage

| Action | How |
|---|---|
| **Open panel** | Press `Ctrl+X` (`Cmd+X` on macOS), or use Tampermonkey menu command **Open Regex Email Finder** |
| **Search emails** | Type a wildcard pattern such as `%@example.com`, then press Enter or click **Find** |
| **Search with regex** | Click **Mode: Email** to switch modes, then enter a regex pattern |
| **Cancel regex search** | Click **Cancel** or press Enter in the pattern field while a regex search is running |
| **Navigate highlights** | Use the previous and next buttons in the footer |
| **Copy one result** | Click a result, or focus it and press Enter or Space |
| **Copy all results** | Click **Copy All** |
| **Export results** | Click **CSV** |
| **Clear results** | Click **Clear** to remove results and highlights and cancel an active regex search |
| **Switch theme** | Click **Light** or **Dark** in the header |
| **Resize panel** | Drag the top-left resize handle, or focus it and use arrow keys; hold Shift for larger steps and press Home to restore the default size |
| **Close panel** | Click the close button, press Escape while focus is inside the panel, or press `Ctrl+X` outside editable fields |

The `Ctrl+X` / `Cmd+X` toggle is ignored inside editable fields, including the panel's pattern field, so normal cut commands still work. Opening the panel focuses the pattern field. Closing it cancels an active regex search and restores the previous focus when possible. Use **Clear** to remove results and highlights.

## How It Works

The script runs at `document-start` and only activates in the top frame. It creates a Shadow DOM panel so its interface does not collide with site styles.

For email mode, it walks page text nodes with `TreeWalker`, applies the generated email regex, and counts unique matches. A second pass over the text map recovers addresses split across inline elements while avoiding overlaps with matches already found in individual nodes. Block boundaries and controls separate text flows.

For regex mode, it builds a flat text map of the page, inserting line breaks around block-level elements so `^` and `$` behave like line anchors. Matching runs in a Web Worker. Match offsets are mapped back to source DOM nodes for highlighting. The worker terminates when the search finishes, fails, times out, or is cancelled.

Highlights use the CSS Custom Highlight API where available. Browsers without that API fall back to injected `<mark>` elements. Rendering is capped at 5,000 highlight fragments; a match spanning several text nodes can use more than one fragment. Result rendering keeps at most 200 result rows in the DOM, with spacer elements and a **Show more** control for larger lists.

## Technical Details

- Userscript name: `Smart Regex Email Finder & Extractor v2`
- Version: `6.5.2`
- Namespace: `https://srfe.local`
- Author metadata: `System`
- Runs at `document-start`
- Matches `*://*/*` and `file:///*`
- Uses `GM_setClipboard`, `GM_addStyle`, and `GM_registerMenuCommand`
- Stores panel dimensions under `srfe-settings-v6` and theme under `srfe-theme-v1`, per page origin
- Defaults to a 480 by 340 pixel panel in dark mode; dimensions are clamped to the viewport
- Exports `matches.csv` with `Email,Occurrences` or `Match,Occurrences` headers
- Quotes CSV text cells, escapes embedded quotes, and prefixes leading `=`, `+`, `-`, `@`, tab, or carriage return characters with an apostrophe
- Rejects email masks that contain more than one `@`
- Uses negative lookbehind and lookahead boundaries for email masks when the browser supports them
- Runs regex patterns with `gmi` flags and skips zero-length matches
- Limits regex worker execution to 3,000 ms, input text to 25,000,000 characters, and nonempty matches to 250,000
- Reports invalid patterns, blocked workers, cancellation, and safety-limit failures in the panel

## Notes

- Designed for large pages, including pages with `200k+` lines; performance depends on page structure and the pattern
- Regex safety limits apply to regex mode. The worker timeout does not include page text-map construction or result rendering
- Exceeding a regex safety limit stops the search without returning partial results
- Highlights are capped at 5,000 fragments without truncating the extracted result list
- Only 200 result rows are rendered at a time, with the window updated while scrolling
- Searches page-body text, including local HTML content where supported; input values, iframe contents, and other elements' shadow roots are not searched
- Search again after page content changes to refresh matches
- The panel is isolated from page CSS through Shadow DOM

## License

MIT

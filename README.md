# Smart Regex Email Finder & Extractor

High-performance Tampermonkey search panel for finding, highlighting, copying, and exporting email addresses or custom regex matches from any webpage.

Smart Regex Email Finder handles large pages without freezing the browser by building a searchable text map once, then projecting matches back onto the page for highlighting. It supports quick email wildcard searches, full regex mode, copy workflows, CSV export, and a persistent resizable panel.

## Core Behavior

| Feature | What it does | How |
|---|---|---|
| **Email Wildcards** | Finds email addresses with simple masks | `%` matches any number of allowed characters, `*` matches exactly one |
| **Regex Mode** | Finds arbitrary text patterns | Uses JavaScript regex with `gmi` flags |
| **Line Anchors** | Lets regex patterns match page lines | Builds a flat page text representation with inserted line breaks |
| **Page Highlights** | Highlights matches directly on the page in cyan | Uses the CSS Custom Highlight API with a `<mark>` fallback |
| **Result List** | Shows deduplicated matches and occurrence counts | Renders results in a scrollable panel |
| **Copy Workflows** | Copies one match or all matches | Uses click-to-copy and **Copy All** |
| **CSV Export** | Downloads matches with counts | Saves `matches.csv` |
| **Persistent Panel** | Remembers panel dimensions | Stores width and height in `localStorage` |

## Modes

| Mode | Best for | Pattern behavior |
|---|---|---|
| **Email** | Fast email discovery | Converts `%` and `*` masks into bounded email regexes |
| **Regex** | Custom page searches | Runs full regex patterns with multiline support |

## Wildcard Reference

| Symbol | Meaning | Example |
|---|---|---|
| `%` | Any number of allowed characters | `john%@%.com` matches `john.doe@company.com` |
| `*` | Exactly one allowed character | `j***@gmail.com` matches `john@gmail.com` |
| `@` | Splits local and domain parts | `%@outlook.%` matches Outlook addresses |
| No `@` | Searches across all domains | `admin%` matches `admin` at any domain |

## Regex Examples

| Pattern | What it finds |
|---|---|
| `^error.*` | Lines starting with `error` |
| `\d{3}-\d{4}` | Phone number fragments such as `555-1234` |
| `https?://\S+` | URLs |
| `error.*fail` | Lines containing both `error` and `fail` |
| `^[A-Z][a-z]+$` | Lines that are a single capitalized word |

## Requirements

- A browser with [Tampermonkey](https://www.tampermonkey.net/)
- Any webpage matching `*://*/*`
- Tampermonkey grants for clipboard, style injection, and menu command registration

## Install

1. Install [Tampermonkey](https://www.tampermonkey.net/) for your browser.
2. Open the raw userscript:

```bash
https://github.com/saintordevil/smart-regex-email-finder/raw/master/smart-regex-email-finder.user.js
```

3. Confirm **Install** in the Tampermonkey editor.

To install manually:

1. Open Tampermonkey > **Create a new script**.
2. Delete the template contents.
3. Paste the contents of `smart-regex-email-finder.user.js`.
4. Save with `Ctrl+S`.

## Usage

| Action | How |
|---|---|
| **Open panel** | Press `Ctrl+X`, or use Tampermonkey menu command **Open Regex Email Finder** |
| **Search emails** | Type a wildcard pattern such as `%@gmail.com`, then press Enter or click **Find** |
| **Search with regex** | Click **Mode: Email** to switch modes, then enter a regex pattern |
| **Navigate highlights** | Use the previous and next buttons in the footer |
| **Copy one result** | Click a result in the list |
| **Copy all results** | Click **Copy All** |
| **Export results** | Click **CSV** |
| **Resize panel** | Drag the top-left resize handle |
| **Close panel** | Press `Ctrl+X`, press `Escape`, or click the close button |

Hotkeys are ignored inside editable fields so normal typing is not interrupted.

## How It Works

The script runs at `document-start` and only activates in the top frame. It creates a Shadow DOM panel so its interface does not collide with site styles.

For email mode, it walks page text nodes with `TreeWalker`, applies the generated email regex, and counts unique matches. For regex mode, it builds a flat text map of the page, inserting line breaks around block-level elements so `^` and `$` behave like line anchors. Match offsets are mapped back to source DOM nodes for highlighting.

Highlights use the CSS Custom Highlight API where available. Browsers without that API fall back to injected `<mark>` elements. Highlight rendering is capped at 5,000 matches, and result rendering is virtualized in batches of 200 rows.

## Technical Details

- Userscript name: `Smart Regex Email Finder & Extractor v2`
- Version: `6.1.0`
- Namespace: `https://srfe.local`
- Author metadata: `System`
- Runs at `document-start`
- Matches `*://*/*`
- Uses `GM_setClipboard`, `GM_addStyle`, and `GM_registerMenuCommand`
- Stores panel dimensions under `srfe-settings-v6`
- Exports CSV files as `matches.csv`
- Rejects email masks that contain more than one `@`
- Uses negative lookbehind and lookahead boundaries for email masks when the browser supports them
- Surfaces invalid regex errors in the panel

## Notes

- Optimized for pages with `200k+` lines
- Highlights are capped at 5,000 matches to avoid browser jank
- Only 200 results are rendered at a time, with more loaded as needed
- The panel is isolated from page CSS through Shadow DOM

## License

MIT

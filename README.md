# Smart Regex Email Finder & Extractor

A [Tampermonkey](https://www.tampermonkey.net/) userscript that finds, highlights, and extracts email addresses (or any regex pattern) from any webpage. Optimized to handle pages with 200k+ lines without freezing the browser.

## Features

- **Dual Mode** — Email wildcard mode for quick searches, full regex mode for advanced patterns
- **Wildcard Syntax** — `%` matches any number of characters, `*` matches exactly one (`test%@gmail.com`, `j***@%.edu`)
- **Full Regex Mode** — Standard regex with `^`/`$` line anchors and multiline support
- **Cyan Highlights** — Matches are highlighted directly on the page with navigation arrows to jump between them
- **Results List** — Deduplicated matches shown in a scrollable list with occurrence counts
- **Click to Copy** — Click any result to copy it, or bulk copy all matches at once
- **CSV Export** — Download all matches as a CSV with occurrence counts
- **Keyboard Toggle** — `Ctrl+X` opens/closes the panel from any page
- **Resizable Panel** — Drag the top-left corner to resize; dimensions persist across sessions

## Installation

1. Install [Tampermonkey](https://www.tampermonkey.net/) for your browser if you haven't already
2. Click **[here](../../raw/main/smart-regex-email-finder.user.js)** to install the script — Tampermonkey will prompt you automatically
3. Click **Install** in the Tampermonkey editor that opens

To install manually:

1. Open Tampermonkey → **Create a new script**
2. Delete the template, paste the contents of `smart-regex-email-finder.user.js`
3. Save with `Ctrl+S`

## Usage

| Action | How |
|--------|-----|
| **Open panel** | Press `Ctrl+X` on any page (or use Tampermonkey menu → Open Regex Email Finder) |
| **Search emails** | Type a wildcard pattern like `%@gmail.com` and press Enter or click Find |
| **Search anything** | Click "Mode: Email" to switch to Regex mode, then use any regex pattern |
| **Navigate matches** | Use the ▲ ▼ arrows in the footer to jump between highlighted matches on the page |
| **Copy one result** | Click any result in the list |
| **Copy all results** | Click "Copy All" |
| **Export** | Click "CSV" to download matches with occurrence counts |
| **Close** | Press `Ctrl+X` again, `Escape`, or click × |

### Wildcard Reference (Email Mode)

| Symbol | Meaning | Example |
|--------|---------|---------|
| `%` | Any number of characters | `john%@%.com` matches `john.doe@company.com` |
| `*` | Exactly one character | `j***@gmail.com` matches `john@gmail.com` |
| `@` | Splits local/domain parts | `%@outlook.%` matches any Outlook address |
| _(omit @)_ | Searches across all domains | `admin%` matches `admin` at any domain |

### Regex Mode

Switch to Regex mode by clicking the "Mode: Email" button. This gives you full regular expression support with multiline matching — `^` and `$` anchor to the start and end of each line, not the entire page.

| Pattern | What it finds |
|---------|---------------|
| `^error.*` | Lines starting with "error" |
| `\d{3}-\d{4}` | Phone number fragments like `555-1234` |
| `https?://\S+` | URLs |
| `error.*fail` | Lines containing both "error" and "fail" |
| `^[A-Z][a-z]+$` | Lines that are a single capitalized word |

In regex mode the script builds a flat text representation of the entire page, inserting line breaks at block-level HTML elements (`<div>`, `<p>`, `<br>`, etc.) so that `^`/`$` anchors behave intuitively even though the underlying DOM is deeply nested.

## How It Works

The script uses a **Shadow DOM** to isolate the panel from the host page, preventing style collisions on any site. Searches run synchronously against a pre-built text map of the page — the DOM is walked once using `TreeWalker`, building a segment index that maps flat text offsets back to their source DOM nodes. Regex matches against this flat text are then projected back onto the original nodes for highlighting.

Highlighting uses the **CSS Custom Highlight API** (`::highlight()`) where supported, avoiding any DOM mutations during search. Browsers that lack this API fall back to injecting `<mark>` elements. Both paths cap at 5,000 highlights to prevent jank on extremely dense pages. Results are virtualized — only 200 are rendered at a time, with more loaded on scroll or click.

Email mode converts wildcard patterns into bounded regular expressions with **negative lookbehind/lookahead** assertions, ensuring partial matches within longer strings are rejected without relying on simple `\b` word boundaries (which mishandle characters like `.` and `+` common in email addresses).

## License

MIT

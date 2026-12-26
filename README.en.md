# AdvancedPixiv

[中文](./README.md) | **English**

**Making Pixiv a little more convenient.**

AdvancedPixiv is a lightweight, dependency-free browser userscript that enhances everyday browsing, collecting, and searching on Pixiv. It adds:

- One-click artwork image downloads with automatic multi-page packaging
- One-click Ugoira-to-GIF conversion
- Direct access to restricted browsing-history entries
- Quick search by numeric PID for artworks and users
- Tag-based quick search with favorites management and import from Pixiv's favorite tags

Install it and go. It does not rely on third-party libraries and tries to stay out of the way of Pixiv's native interactions.

---

## ⚠️ Disclaimer

Please read this before using AdvancedPixiv. By installing or using the script, you acknowledge and agree to the following:

- This script is provided for **personal browsing convenience and learning purposes only**. It is **not affiliated with Pixiv** and does not represent Pixiv's official position.
- The image download feature only saves resources that you are already able to access in the page. **Copyright of downloaded content belongs to the original authors and Pixiv.** You must comply with Pixiv's Terms of Service, authors' usage policies, and applicable laws.
- **Do not use this script for bulk scraping, commercial use, redistribution, malicious requests, or any other abusive behavior.** You are solely responsible for any account restrictions, bans, service disruption, or other consequences.
- Browsing-history unlocking only improves **front-end page display and click interaction**. It does not bypass login, payment, permission, or other access controls, and it does not modify Pixiv server data.
- The script relies on Pixiv's current page structure. Some features may stop working after Pixiv changes its site. The script is provided **"as is"**, without guarantees of availability, accuracy, or fitness for a particular purpose.
- If Pixiv's terms, page policies, or interfaces change, or if Pixiv explicitly requests related features to stop, please stop using and uninstall the script immediately.
- If you enjoy an artist's work, please support them through Pixiv's official channels such as bookmarks and follows.

---

## ✨ Features

### 1. Artwork Image Download & Automatic Packaging

A download button is added to the lower-left corner of illustration and manga artwork pages.

- Single-image artworks are downloaded directly. Multi-page artworks are automatically packaged as **ZIP** by default, or **TAR**/**7z** if configured, before saving. All ZIP entries are compressed with native DEFLATE, falling back to store only when DEFLATE is unavailable or compression fails; 7z is an optional solid high-compression format that requires the separate AdvancedPixiv 7z extension.
- Ugoira animations are automatically encoded to **GIF** by the script (built-in, dependency-free encoder). If the `ENCODE_UGOIRA_GIF` option is disabled, the original frame archive (`.zip`) and frame sequence info (`.json`) are downloaded instead, so you can encode lossless animations (e.g. webp) with other tools.
- A simple task queue is included: up to two downloads run at the same time, and the task panel lets you view progress, cancel tasks, retry failed ones, and clear completed records.
- Image retrieval uses multiple fallback strategies so it can better cope with dynamic page changes and loading behavior.

### 2. Browsing History Quick Jump

On the browsing-history page, restricted gray entries become clickable links to the corresponding artworks.

- Clicking an entry goes directly to the artwork page, without opening a preview or an extra tab.
- Familiar opening behaviors are preserved: holding Ctrl / Cmd / Shift and similar modifier keys keeps the browser's native new-tab behavior.
- The page title is adjusted, and a hint is shown that novel history records are not currently supported.
- Interfering fixed banners on the page are cleaned up as well.

### 3. PID Quick Search

Two PID search options are added to Pixiv's search-type dropdown menu:

- **Illustration / Manga: PID** — enter an artwork PID and go directly to the artwork page.
- **User: PID** — enter a user PID and go directly to the corresponding user profile.

After selecting a PID mode, the search box switches to the corresponding input hint. Enter a numeric PID and press Enter to jump. If the format is invalid, a notice is shown and ordinary search is not triggered.

Native search options such as Illustration / Manga, Novels, Collections, and Users still use Pixiv's original search behavior. PID mode and normal search mode do not interfere with each other.

### 4. Tag Quick Search & Favorites Management

A unified **"# Search by Tag"** button appears next to the like / bookmark / view-count row on artwork pages, and next to Pixiv's "Favorite Tags" section in the search panel.

**Searching Tags**

- When opened from an artwork page, the popup lists the current artwork's tags and your favorite tags. When opened from the search panel, only favorite tags are shown.
- Each tag displays both its original text and a light-gray translation for easier recognition.
- Multiple tags can be selected for combined search. Selecting one tag uses the tag page; selecting multiple tags uses a combined tag search.
- A **Safe / R-18** filter is available; the two options are mutually exclusive. If neither is checked, no rating filter is appended.
- You can configure whether special tags such as Original, AI-generated, and R-18 are shown. "健全" and "閲覧注意" are treated as normal tags.
- Navigation prefers in-site switching, so the page does not reload and ongoing download tasks are not interrupted.

**Favorite Tags**

- Each tag row has a star button on the right. Click once to favorite, click again to remove.
- You can manually add tags, and use the format `tag name||translation` to record a translation as well, for example `Arknights||明日方舟`.
- Favorites can be saved locally and remain available after refreshing or reopening the page, controlled by a configuration switch.
- When there are many favorites, they are automatically paginated with 6 tags per page to keep the popup compact.
- After removing a favorite, the tag does not disappear immediately from the current popup; it is removed the next time the popup is opened, making it easier to undo.
- The "Clear Favorites" button shows a confirmation dialog before clearing all favorites.

**Importing Pixiv's "Favorite Tags"**

Pixiv's own "Favorite Tags" can be imported with one click:

- In Pixiv's Favorite Tags management interface or search-panel popup, an **"Import to AdvancedPixiv Tag Search"** button is added.
- Clicking it imports official favorite tags and their translations into the script. Duplicate tags are skipped automatically, and the result notice reports how many were added and skipped.

---

## 💡 Design Highlights

| Highlight | Description |
|---|---|
| Multi-level data retrieval | Artwork information is attempted from several sources in order, with fallback options if one source fails |
| Native compression | ZIP uses the browser-native `CompressionStream('deflate-raw')` to DEFLATE-compress each file; the packaging logic is built in with no extra packaging library |
| Optional 7z high compression | When needed, multi-page artworks can be packed as 7z (LZMA2 solid compression), performed by the separate 7z extension so the main script stays lean and loads it on demand |
| Dynamic-page adaptation | Page changes and route switches are monitored, so buttons and features update with the page instead of becoming stale after one click |
| Manageable download tasks | Downloads have a queue and status, with cancel, retry, and clear support |
| Stable tag selection state | Checked states do not get lost when the interface re-renders |
| More forgiving favorites behavior | Removed favorites remain visible in the current popup and are updated the next time it opens |
| Easy debugging | Console state interfaces are available for troubleshooting |

---

## 📦 Installation & Usage

### Installation

1. Install a userscript manager such as [Tampermonkey](https://www.tampermonkey.net/) or Violentmonkey.
2. Add `AdvancedPixiv_v5.3.0.js` to the manager and enable it.
3. Open [pixiv.net](https://www.pixiv.net/) and use the features on artwork pages, the history page, or the search box.

> The userscript manager must support `GM_xmlhttpRequest` for downloading image resources.
> Matching scope: `https://www.pixiv.net/*`

### Usage Tips

- **Download**: Open an illustration or manga artwork page and click the download button at the lower left. Multi-page artworks are automatically packaged before saving.
- **History**: Open the browsing-history page and click unlocked gray entries to visit the artwork.
- **PID Search**: Expand the search-type menu, choose "Illustration / Manga: PID" or "User: PID", enter the number, and press Enter.
- **Tag Search**: Click "# Search by Tag" on an artwork page to select tags. You can also import favorites from Pixiv's Favorite Tags popup.

---

## ⚙️ Personalization

Four common configuration options are available at the top of the script. Edit and save the script for the changes to take effect:

```js
// Multi-page packaging format: 'zip' (default), 'tar' or '7z'
const ARCHIVE_FORMAT = 'zip';

// Whether to save favorite tags in browser local storage
const SAVE_TAG_FAVORITES = true;

// Whether to show special tags such as Original, AI-generated, and R-18
const SHOW_SPECIAL_TAGS = false;

// Whether to automatically encode Ugoira animations to GIF (disable to download original frames ZIP + JSON)
const ENCODE_UGOIRA_GIF = true;
```

| Option | Values | Purpose |
|---|---|---|
| `ARCHIVE_FORMAT` | `zip` / `tar` / `7z` | Packaging format for multi-page artworks (7z requires the 7z extension) |
| `SAVE_TAG_FAVORITES` | `true` / `false` | Whether favorite tags persist across refreshes |
| `SHOW_SPECIAL_TAGS` | `true` / `false` | Whether special tags are shown in the tag list |
| `ENCODE_UGOIRA_GIF` | `true` / `false` | Whether Ugoira is auto-encoded to GIF (off downloads original frames + JSON) |

> If an unrecognized value is entered, the script falls back to a safe default and prints a warning in the console.

---

## ⚠️ Known Limitations

- **Ugoira animations are encoded to GIF by default** (256-color palette, which may not be lossless). For lossless animation, disable `ENCODE_UGOIRA_GIF` to download the original frames and encode them with other tools (e.g. webp).
- **Novel browsing-history records cannot currently be unlocked.**
- Features depend on Pixiv's current page structure. Some features may need adaptation after Pixiv updates its site. You can report issues through the debugging interfaces or the feedback channel.
- Packaging uses a built-in implementation. All ZIP entries are compressed with native DEFLATE; it falls back to no compression only when DEFLATE is unavailable or compression fails. Extended formats such as ZIP64 are not currently supported.
- 7z is an optional LZMA2 solid-compression format (requires the AdvancedPixiv 7z extension). That extension relies on an external library, 7z-wasm (a ~1.6 MB WASM compression engine fetched from a CDN on first use). Because images are already compressed, 7z only yields a noticeable size reduction when packaging a large number of images at once.
- The 7z extension script is provided by ChatGPT; our thanks to ChatGPT.
- Clicking history records navigates in the current page, which interrupts ongoing download tasks. A prompt is shown before leaving the page.
- This script only enhances the web browsing experience. It does not provide login bypass or bulk-scraping capabilities. Please respect Pixiv's and authors' usage terms when downloading.

---

## 🔧 Developer Debugging

The following state interfaces are available in the browser developer tools Console; their version numbers match the script:

| Debug Interface | Purpose |
|---|---|
| `window.__PIXIV_DL__` | View download tasks and artwork resolution state |
| `window.__PXHR__` | View history-module state and statistics |
| `window.__PIXIV_PID__` | View the current PID search mode |
| `window.__PIXIV_TAG__` | View tag popup, favorites, rating, and search-context state |

---

## 📌 Project Information

- **Project**: AdvancedPixiv
- **Current Version**: `5.3.0`
- **Platform**: Pixiv Web
- **Type**: Browser userscript
- **Authors**: MCcreeper_0, DeepSeek, ChatGPT

---

**AdvancedPixiv** — put common actions right into the page, with fewer clicks and fewer extra tabs. Enjoy using it, and feel free to share feedback and suggestions.

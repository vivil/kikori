[日本語](README.ja.md) | English

# kikori-mobile

kikori-mobile is an MCP server that opens web pages in a browser on an Android device and checks them against the WCAG 2.2 success criteria. It is the mobile counterpart of [kikori](https://github.com/vivil/kikori#readme), which checks pages in a desktop browser.

The checks run in the browser on the device itself, so the results reflect its engine, fonts, screen size and touch input. The checks, criterion numbers, statuses and the way the model is asked to judge are the same as in kikori.

kikori-mobile is not affiliated with Deque Systems, axe-core or Google.

> **Experimental.** The output may change.

## What it checks

| Tool | Success criteria | What it examines |
|---|---|---|
| `audit_page` | Every WCAG 2.2 or 2.1 criterion | Runs every check below that is available in a browser on a device, and returns a status for each criterion |
| `check_axe` | Criteria covered by axe-core | Detects problems with text alternatives, contrast, labels, ARIA, language declarations and more |
| `check_text_spacing` | 1.4.12 Text Spacing | Widens line height and letter spacing, compares before and after, and detects clipped and overlapping text |
| `check_link_purpose` | 2.4.4 / 2.4.9 | Fails a link whose accessible name is only a generic phrase, such as "here" or "more", when no sentence, paragraph, list item, table cell or header, or `aria-describedby` gives it context (2.4.4). The phrase alone fails 2.4.9, unless the page has a control that may change the link text (F84), which makes it a review item. Asks for review when the context or the name cannot be determined, or when the heading before the link may give its purpose |
| `check_presentation` | 2.5.5 / 2.5.8 / 1.4.8 / 2.2.2 / 1.4.2 / 1.3.5 / 1.3.3 / 1.3.1 / 3.3.2 / 3.1.1 / 3.1.2 / 1.2.2 / 1.2.4 / 1.2.9 | Detects small or crowded targets, hard-to-read text layout, content that keeps moving, autoplaying sound, fields without autocomplete or with an `autocomplete` value that does not fit their `type`, fields whose only visible cue is a placeholder, and `lang` attributes that do not fit the script of their text. Text that looks like a heading but is not marked up as one is passed on as candidates for judgment, and so are fields that take input, for their labels or instructions. With the experimental check `media`, also flags captions that are empty or stop early, and media that look like a live stream |
| `check_interaction` | 1.4.13 / 2.1.4 / 3.2.2 / 2.5.1 / 2.5.2 / 2.5.4 / 2.5.7 / 3.3.8 / 3.3.9 / 1.4.11 / 2.3.1 / 4.1.3 / 2.1.1 / 3.2.1 / 2.2.4 / 3.2.5 | Tries hover, character keys and field changes, and examines event listeners, boundary contrast, dragging, settings that obstruct authentication and new windows |
| `check_form_errors` | 3.3.1 / 3.3.3 / 3.3.4 / 3.3.6 / 4.1.3 | Experimental (`form-errors`). Submits the first three forms, each empty and with wrongly formatted values, with the network blocked, and records how errors are shown, tied to fields and announced |
| `check_time_limits` | 2.2.1 / 2.2.3 | Experimental (`time-limits`). Advances the page's clock by two hours and looks for script-driven moves to another page, dialogs and notices of expiry |
| `check_ja_reading` | 1.3.2 / 3.1.6 | Experimental (`ja-reading`). Finds Japanese text that a screen reader is likely to read differently from what the author meant |
| `check_states` | 4.1.2 / 2.4.3 and what axe covers | Available only with `--states`. Presses controls that declare they open something, such as menus, dialogs, tabs and accordions, and checks the content that appears |
| `check_extra_reviews` | 4.1.2 / 2.1.1 / 1.3.1 / 2.2.2 / 2.1.4 | Experimental (`extra-reviews`). Looks at patterns the default checks leave out and returns them for review: iframes that share a name, iframes taken out of the tab order, header cells with no cell assigned, text that keeps being rewritten, and shortcuts on symbol keys |
| `collect_evidence` | Criteria that need a judgment about content | Returns the question to answer, the condition for a failure, the material to judge from, and a screenshot of the viewport |
| `capture_screenshot` | - | Returns a screenshot of the viewport. With a selector, it scrolls to that element first |

How each check works, how to read `audit_page` and how the model is asked to judge are the same as in the [kikori README](https://github.com/vivil/kikori#readme).

The following tools in kikori are not in kikori-mobile.

| Tool | Why it is not available |
|---|---|
| `check_reflow` | It reproduces a desktop screen zoomed to 400% by narrowing the viewport to 320px. A mobile browser shows a page without a viewport declaration at a wide width, scaled down, so the same method does not apply |
| `check_keyboard_focus` | The step that compares focus indicators in screenshots does not work under device conditions yet |
| `audit_site` | Auditing several pages has not been verified in a browser on a device yet |
| `list_site_urls`, `audit_urls` | Experimental (`site-scope`). Collecting candidate URLs and auditing several URLs have not been verified in a browser on a device yet |

`audit_page` skips `check_reflow` and `check_keyboard_focus` and says so in the result. Check the criteria they cover (1.4.4, 1.4.10, 2.1.1, 2.4.3, 2.4.7 and others) with kikori.

## Getting started

You need:

- Node.js 22.24.0 or later on the 22 line, 24.24.0 or later on the 24 line, or 26.15.1 or later
- `adb` from the Android SDK Platform-Tools, on your `PATH`
- one Android device with USB or wireless debugging enabled
- a Chromium-based browser on the device, such as Chrome, Chrome Beta or Brave

Nothing has to be installed on the device.

1. Enable USB or wireless debugging in the developer options of the device.
2. Connect the device and check that `adb devices` lists it as `device`.
3. Turn the screen on and unlock the device.
4. Register the server with your agent, giving the browser to use and the host to check.

```sh
npx -y kikori-mobile --browser com.android.chrome --allow-host example.com
```

kikori-mobile is an MCP server that talks over standard input and output, so any agent that supports MCP can use it. How a server is registered depends on the agent. In Claude Code, put `claude mcp add kikori-mobile --` in front of the command above. In Codex, put `codex mcp add kikori-mobile --` in front of it. For other agents, such as Cursor or Gemini CLI, register the same command in the way their documentation describes.

`--browser` takes the package name of the browser: `com.android.chrome` for Chrome, `com.chrome.beta` for Chrome Beta, `com.brave.browser` for Brave.

Then ask the agent something like "audit `https://example.com/` in the phone's browser".

## Startup options

Which browser is used and which hosts are checked are decided by a person at startup. They cannot be changed through tool arguments.

| Option | Environment variable | Meaning |
|---|---|---|
| `--browser <package>` | `KIKORI_ANDROID_BROWSER` | Browser to run the checks in. Required |
| `--serial <id>` | `KIKORI_ANDROID_SERIAL` | Serial of the device, as listed by `adb devices`. When omitted, the only connected device is used |
| `--lang <ja\|en>` | `KIKORI_LANG` | Language for results and errors. Defaults to `ja` when the system locale is Japanese, otherwise `en` |
| `--allow-host <host>` | `KIKORI_ALLOWED_HOSTS` | Host that may be opened. Repeatable, or comma-separated. When omitted, only `localhost`, `*.localhost`, `127.0.0.1` and `[::1]` may be opened. `*` means every host |
| `--allow-frame-host <host>` | `KIKORI_ALLOWED_FRAME_HOSTS` | Host that iframes in the page may load. `self` means the host of the audited page, `*` means any host. When omitted, every iframe load is blocked |
| `--storage-state <path>` | `KIKORI_STORAGE_STATE` | File holding a logged-in state (Playwright storageState format) |
| `--keep-record <directory>` | `KIKORI_KEEP_RECORD` | Keep a record of the checks (screenshots and a manifest) in this directory, one folder for each page. On a device the screenshots cover the viewport. They show the page as it was displayed, including any personal data on it, and are not sent anywhere |
| `--keep-record-scope <review\|all>` | `KIKORI_KEEP_RECORD_SCOPE` | Which pages to keep. `review` (default) keeps pages with a failed or to-review criterion, `all` keeps every page |
| `--keep-record-trace` | `KIKORI_KEEP_RECORD_TRACE=1` | Also keep a Playwright trace of the checks that operate the page |
| `--experimental <name>` | `KIKORI_EXPERIMENTAL` | Turns on an experimental check: `media`, `form-errors`, `time-limits`, `interaction-motion`, `ja-reading`, `site-scope` or `extra-reviews`. Repeatable, or comma-separated. They are described in the [kikori README](https://github.com/vivil/kikori/blob/main/README.md#experimental-checks), and none of them has been run on a device yet |
| `--states` | `KIKORI_STATES=1` | Turns on the check `states`, which presses controls that declare they open something and checks what appears. It is described in the [kikori README](https://github.com/vivil/kikori/blob/main/README.md#checks-that-run-only-when-asked), and has not been run on a device yet |

Options take precedence over environment variables.

## Input

Every tool requires `url`. `http` and `https` URLs are accepted. `file` URLs cannot be opened.

| Argument | Applies to | Description |
|---|---|---|
| `url` | all | URL of the page to check |
| `waitForSelector` | all | After load, wait until this element appears. Use it to wait for an SPA to render |
| `waitMs` | all | Extra time to wait after load, in milliseconds |
| `allowErrorPage` | all | Also check a page that was answered with an HTTP status of 400 or above, such as a 404 or 403 page. Without it, such a page is not checked and the tool returns an error that names the status. Default `false` |
| `level` | `audit_page`, `check_axe` | Target conformance level (`A`, `AA`, `AAA`). Default `AA` |
| `wcag` | `audit_page`, `check_axe` | WCAG version (`2.2` or `2.1`). Default `2.2` |
| `judgments` | `audit_page` | Judgments made by the model or a person |
| `motion` | `audit_page`, `check_presentation` | Whether to compare screenshots to find content that keeps moving. Default `true` |
| `criteria` / `screenshot` | `collect_evidence` | Criteria to gather material for, and whether to attach a screenshot |
| `media` | `audit_page`, `check_presentation`, `collect_evidence` | Whether to look at video and audio. `false` keeps kikori from reading media files for captions and alternatives; the file of an autoplaying video is still read to check for sound (1.4.2). Default `true`. Only with the experimental check `media` |
| `mediaFrames` | `collect_evidence` | Whether to attach frames taken partway through each video. Default `true`. Only with the experimental check `media` |
| `selector` | `capture_screenshot` | Scroll to this element before capturing |

The `width` and `height` arguments are accepted but not used. The viewport matches the device screen.

## Output

The result has the same shape as in kikori: `findings` hold a success criterion, a severity (`fail` or `review`), a CSS selector and a message. In kikori-mobile:

- `viewport` holds the viewport that was actually used.
- `notes` name the device model, the browser and its version, the viewport and the device pixel ratio.
- Values in URLs and HTML that may be secret are replaced with `***` and a number, as described in the [kikori README](https://github.com/vivil/kikori/blob/main/README.md#values-left-out-of-the-result).
- Screenshots cover only the viewport. The whole page and a crop of one element cannot be captured.

A result with no findings is not proof of conformance.

## How a check runs

- It runs in a browser context that is separate from the open tabs and their cookies, and discards it afterwards. This is close to incognito mode. The tab used for the check is not shown on the device screen.
- The width and the device pixel ratio of the viewport match the device screen. The height is an estimate that subtracts the system bars and the browser toolbar.
- Restrictions such as `--allow-host`, and the network freeze during interaction, work as they do in kikori.
- For a `localhost` URL, `adb reverse` connects the same port on the device to this computer for the duration of the check, so a development server can be checked in the browser on the device. Only the port of the audited URL is connected. Other ports on `localhost` point at the device itself, so requests to them are blocked.
- While the port is connected, other apps on the device can reach the server on this computer through it. If the same port was already connected with `adb reverse` before the check, kikori-mobile uses that connection as it is and leaves it in place afterwards.
- When an allowed host redirects to `localhost` on the device, that request cannot be stopped before it is sent. kikori-mobile sees where it arrived and returns no result for the check.

## What is done to the device

- The chosen browser is brought to the foreground, because it does not accept a remote debugging connection otherwise.
- While a check runs, a key event is sent every 10 seconds so the screen does not turn off.
- When the screen is off or the device is locked, the check returns an error and does nothing.
- Device settings are not changed.

## Open tabs and cookies

Connecting Playwright straight to the remote debugging of a browser gives it control over every open tab and its cookies. kikori-mobile puts a proxy in between that passes only the traffic belonging to the browser context of the check. Open tabs and cookies are not visible to the check, and the browser is neither closed nor reconfigured.

Even so, two cases are not covered. When a check starts, a port to the remote debugging is open on this computer for a few seconds, and other programs on the same computer can connect to it without going through the proxy. And when another app on the device listens while posing as the chosen browser, kikori-mobile may not be able to tell. A browser kept for testing, with no personal data in it, such as a Chrome Beta you do not otherwise use, is the safe choice.

## Limits

- Only Chromium-based browsers on Android are supported. Firefox uses a different remote debugging mechanism and does not work.
- The tab under check is not shown on the device screen. Behaviour that only happens in a visible tab, such as the browser toolbar sliding in and out or the screen rotating, is not reproduced.
- The height of the viewport is an estimate, because the browser does not report the height of its toolbar.
- Bringing in a logged-in state with `--storage-state` has not been verified yet.
- Assistive technology on the device is not used. This check does not show how TalkBack actually reads a page.
- A request to the device itself is recognised by its host name only: `localhost`, `*.localhost`, an address in `127.0.0.0/8`, `0.0.0.0`, `[::1]` and IPv4 addresses embedded in IPv6. A host allowed with `--allow-host` whose DNS name points at `127.0.0.1` is not recognised, so its requests reach services running on the device. Allow only hosts you trust.

## Roadmap

- `check_keyboard_focus` and `audit_site` in a browser on a device.
- A way to check reflow that fits a mobile browser.
- Confirming on a device the checks that have only been run on a computer so far: moving content (2.2.2) in a tab that is not shown on the screen, video frames, form errors and time limits.
- Checking what TalkBack reads is under consideration.
- Support for iPhone is under consideration.

## Development

This package lives in the kikori repository. The checks themselves are in `packages/core` and are shared with kikori. kikori-mobile holds the device communication, the proxy and its startup options.

```sh
npm ci                                   # run at the repository root
npx playwright install chromium          # the browser the tests use
npm test --workspace kikori-mobile
```

The tests use Chromium on this computer and a stand-in for `adb` in place of a device. They need neither a device nor the Android SDK.

## License

[MIT](LICENSE)

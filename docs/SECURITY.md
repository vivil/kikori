# Security

English | [日本語](SECURITY.ja.md)

## Reporting a vulnerability

Report it privately through GitHub: open [Report a vulnerability](https://github.com/vivil/kikori/security/advisories/new). Do not open a public issue or pull request for it.

Please include:

- the package (kikori or kikori-mobile) and its version
- the startup options you used
- the steps or a small page that shows the problem
- what an attacker could do with it

Replace real tokens, cookies and personal data with made-up values.

These are examples of what to report:

- a tool argument or a page makes kikori open a host or a file outside the range set at startup, in a way not listed under [Limits of the restriction](#limits-of-the-restriction)
- a value listed as always replaced in [Values left out of the result](../README.md#values-left-out-of-the-result) appears in a result
- a page runs code on the computer that runs kikori
- on a device, a check reaches the open tabs or cookies of the browser

A wrong accessibility finding is not a vulnerability. Report it as an ordinary [issue](https://github.com/vivil/kikori/issues).

## Supported versions

| Package | Versions that get security fixes |
|---|---|
| kikori | The latest release |
| kikori-mobile | The latest release |

Fixes go into a new release. They are not carried back to older versions, so update to the latest one.

## What kikori protects against

The model that calls kikori may be misled, for example by text on a page it read. The audited page may also be hostile. Results and screenshots go back to the model, so kikori limits what it can be made to read or do.

A person decides the range at startup, and no tool argument can widen it:

- **Hosts.** Without `--allow-host`, only servers on this computer can be opened. The list covers the page, its redirects, and its images, scripts and connections. Giving `--allow-host` replaces the default list, and `*` allows every host.
- **Iframes.** Every iframe that would load from a URL is blocked unless `--allow-frame-host` allows it.
- **Files.** `file` URLs open only HTML files inside `--file-root`, which is the directory kikori was started in by default. A page opened this way can load any file in that directory. `--no-file` turns `file` URLs off. kikori-mobile does not open them.

The exact rules are in [Startup options](../README.md#startup-options).

### Limits of the restriction

- Hosts are compared by name, not by address. If the DNS name of an allowed host points to an internal server, kikori opens that server.
- A few kinds of traffic do not pass the request checks: prefetch and prerender requests from speculation rules, and some WebSocket and WebTransport connections made in a worker. The details are in [How the checks work, and their limits](../README.md#how-the-checks-work-and-their-limits).
- The desktop version runs Chromium without its operating system sandbox, which is the default of Playwright. The restrictions above do not contain a page that exploits a flaw in the browser. To audit a page you do not trust, run kikori in a container or a virtual machine that holds nothing sensitive.

List only hosts you trust. Avoid `*` where kikori can reach an internal network.

## Login states

`--storage-state` lets kikori open pages as a logged-in user.

- The file holds session cookies. Treat it like a password: keep it out of version control and limit who can read it.
- Use a test account with as few rights as possible. What the account can see is handed to the model.
- Only cookies and local storage for hosts on the `--allow-host` list are loaded. With `*`, everything in the file is loaded. kikori never writes to the file.
- With a login state loaded, some checks that try controls block every request while they do so. These include `check_interaction` and `check_states`. `check_keyboard_focus` blocks requests other than GET and HEAD.
- `audit_site` does not follow links on its own in this mode, because a link may log out or delete something.

These measures do not make every audit free of side effects. The page's own scripts run as it loads, and a site that changes something on a GET request can be affected. Do not use an account whose data you cannot afford to change.

See [Pages behind a login](../README.md#pages-behind-a-login) for the steps.

## Values that are masked

Results may be sent to a model, so kikori replaces values that may be secret with `***` and a number. It does so in results, errors, progress messages and `manifest.json`. Examples are:

- query values whose names suggest a secret, such as `token`
- the values of password fields
- values of the login state whose names suggest a secret, such as `sid`

The full list is in [Values left out of the result](../README.md#values-left-out-of-the-result). It has two parts. Values that are always replaced are known from where they come from, and one of them in a result is a vulnerability. Values that are replaced when recognised depend on how they look. Report a missed one as an ordinary issue.

**Masking lowers the chance of a leak. It does not catch every secret.** The following are not masked:

- a secret that is not in a field or in the login state, when it is written as ordinary text, in the path of a URL, or under an ordinary name
- short values that cannot be told apart from ordinary words and numbers
- values in the URL that you passed to the tool
- anything visible in a screenshot, and anything in a trace

Do not audit a page that shows secrets you would not hand to the model.

## Kept records

kikori keeps no record of its checks unless it is started with `--keep-record`.

- Screenshots show the page as it was displayed, including personal data.
- A trace (`--keep-record-trace`) also holds network traffic. With a login state, that includes cookies and `Authorization` headers as they were sent. Never share such a trace.
- Folders and files are created so that only the current user can read them, where the operating system supports it. kikori does not delete kept records later. Remove them when you no longer need them.
- kikori does not serve traces to the MCP client.

See [Keeping a record of the checks](../README.md#keeping-a-record-of-the-checks).

## Where data goes

kikori returns results to the MCP client that called it. What the client and its model do with them is up to their own settings and terms. kikori does not send results anywhere else.

The audited page is loaded from its servers as in any browser, so those servers see the requests. On first use, the desktop version downloads its browser through Playwright, unless `--no-auto-install` is given.

## On an Android device

kikori-mobile checks pages in a separate browser context and puts a proxy between the check and the browser, so the open tabs and cookies stay out of reach. For a few seconds at the start of a check, other programs on the same computer can reach the browser without the proxy. Use a browser kept for testing.

The details are in [Open tabs and cookies](../packages/mobile/README.md#open-tabs-and-cookies) and [Limits](../packages/mobile/README.md#limits).

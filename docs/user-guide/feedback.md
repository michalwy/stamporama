# Reporting a problem

Something does not work, something could be better, or you have a question about Stamporama itself:
say so from where you are.

**Whether reports go to whoever runs your installation is that installation's setting, and it is off
unless they turned it on.** The icon in the sidebar says which it is:

- **Report a problem**: in-app feedback is on, and the rest of this page is about it.
- **Report an issue on GitHub**: it is off. The link opens a new, empty issue in the Stamporama
  project, in a new tab. That page is public and needs a GitHub account, so leave out names, addresses
  and links to pages somebody shared with you. The pages shared by link then carry no way to report.

## Turning it on

For whoever runs the installation: set `STAMPORAMA_FEEDBACK=on` in its `.env` and start the app
again. Turn it on only if somebody reads the reports: a person who sends one expects an answer.
Leaving it out, or empty, is off.

Turning it off deletes nothing. The reports already sent are kept, and are listed again once it is
turned on. Pictures of closed reports are still deleted after 90 days, on or off.

**Updating from a version that always had it:** set `STAMPORAMA_FEEDBACK=on` before you update to keep
it. Older versions ignore the setting, so it can be there early.

## From inside a collection

Choose **Report a problem** — the speech-bubble icon in the row at the bottom of the sidebar. Pick what it is — a **problem**, an **idea** or a **question** — and write what you did,
what you expected and what happened.

Sent with your words, so you do not have to describe your own machine: the address of the screen
you are on, the app's version, your browser, the window size, your language and time zone, the
theme, and the last few script errors the page ran into, if any. Nothing from your collection is
attached.

## Adding pictures

A screenshot often says more than a paragraph. **Paste one** (Ctrl+V, or ⌘V on a Mac) anywhere in
the dialog — the message field included — or choose **Add pictures** to pick files. Each picture is
shown under the message with a button to remove it again.

Up to **5 pictures** go with one report, each at most **10 MB**, and only pictures: **PNG, JPEG or
WebP**. Anything else is refused with a sentence saying why, before or when you send. The same holds
on a page shared with you, with or without an account.

A screenshot shows whatever was on the screen. Crop or cover what you would not want the
administrator to read before you attach it.

Pictures are not kept for ever: **90 days after a report is closed** (resolved or dismissed), its
pictures are deleted. The report itself stays.

## From a page shared with you

The pages a seller shares by link — an offer's specification, a proposal, a post's preview, a
choice of copies, a trade — carry a small **Report a problem** link at the bottom, in the page's
language, with a **Source code** link to the program's source beside it. Reporting needs no account. You may leave an email address if you want an answer; it is
optional. You may add pictures the same way as inside the app (above).

The link in your address bar is private to you, so it is **not** stored with the report: only which
kind of page it was.

## Where reports go

To whoever runs the instance, never to the Stamporama project: they are listed in the [administrator's panel](admin.md#feedback-reports),
where each gets a status and, when it becomes one, a link to the issue tracking it.

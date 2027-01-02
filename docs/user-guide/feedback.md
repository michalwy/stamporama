# Sending feedback

Something does not work, something could be better, or you have a question about Stamporama itself:
say so from where you are.

**Whether reports go to whoever runs your installation is that installation's setting, and it is off
unless they turned it on.** The icon in the sidebar says which it is:

- **Send feedback**: in-app feedback is on, and the rest of this page is about it.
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

Choose **Send feedback** — the speech-bubble icon in the row at the bottom of the sidebar. Pick what it is —
a **problem**, an **idea** or a **question** — and write what you did, what you expected and what happened.

Sent with your words, so you do not have to describe your own machine:

- your account, so the administrator sees your name and email address, and the collection you are in;
- the address of the screen you are on, with its filters and search;
- the app's version;
- your browser, the window size, your language and time zone, and the theme (light or dark);
- the last few script errors the page ran into, if any.

The dialog names the same things under the form. **Show all that is sent along** opens the list with every
value, exactly as it will be stored, so you can read it before you send. None of the stamps, prices or photos in your
collection are attached; only what you write and the pictures you add, with their file names.

If a report cannot be sent, because a picture is too large or too many were sent within an hour, the dialog says
why and stays open. What you wrote and the pictures you added are still there.

Once it is sent, the thanks tell you its [number](#the-number-of-a-report), and **See your report** opens it under
[My feedback](#my-feedback).

## Adding pictures

A screenshot often says more than a paragraph. **Paste one** (Ctrl+V, or ⌘V on a Mac) anywhere in
the dialog — the message field included — or choose **Add pictures** to pick files. Each picture is
shown under the message with a button to remove it again.

Up to **5 pictures** go with one report, each at most **10 MB** and **20 MB together**, and only pictures: **PNG, JPEG or
WebP**. Anything else is refused with a sentence saying which limit was passed, before or when you send. The same holds
on a page shared with you, with or without an account.

A picture's hidden data — where and when it was taken, and with what device — is removed when the report is sent.

A screenshot shows whatever was on the screen. Crop or cover what you would not want the
administrator to read before you attach it.

Pictures are not kept for ever: **90 days after a report is closed** (resolved or dismissed), its
pictures are deleted. The report itself stays.

## Through your assistant

Where in-app feedback is on, an [assistant you connected](agent-api.md#sending-feedback-about-stamporama-itself)
can send the report for you, for example when one of its own tools fails. It is sent in your name, as if you
had written it here, and is marked as sent by an assistant. There is no screen to describe, so besides
your account and the app's version nothing is sent but the words and the pictures. Pictures sent this way
may be at most 6,000,000 bytes (6 MB) together; larger ones can be sent from the app. Reports sent here and
by the assistant count together: at most 30 an hour.

The assistant can also list the reports you have sent, from the app or through it, say where each one
stands, and answer or reopen one for you: the same as under [My feedback](#my-feedback).

## The number of a report

Every report has a **number** of five characters, such as **4W8PM**: use it when you talk or write about the report. You
read it in the thanks after sending, in [My feedback](#my-feedback) and in the [mail about it](#mail-about-your-reports),
and your assistant can tell it. Whoever runs your installation finds the report by it. Reports sent before there were
numbers have one too.

It has no 0, 1, I, L or O and no vowels, so it is hard to misread, and capital or small letters make no difference. It
does not count reports, and opens nothing by itself. Very rarely two reports have the same one: their dates tell them
apart.

## My feedback

**My feedback**, the icon beside *Send feedback* at the bottom of the sidebar, lists the reports you have sent
while signed in, the one that changed last first: how each begins, its number and when you sent it, its kind, its status and
its last change. They are yours and not a collection's, so the list is the same in each of your collections. One
your assistant sent says so. **Reply** stands beside the status when the last word came from *Support*. Reports
sent from a shared page without signing in are nobody's and are not in the list.

If you sign in to Stamporama through another service, you may use it at more than one address. The list then holds
the reports you sent from this one, and says so.

Open a report to see its number, all you wrote, the names of the pictures you added, its status and the conversation about it.

**When there is a question for you**, the report is *Waiting on you*, in amber. The *My feedback* icon shows how
many wait, and the bell lists them under [Question about your feedback](action-items.md#what-it-reports). Both
go away with your answer.

## Mail about your reports

Where your installation [sends mail](email.md), you get one when *Support* has written to you about a report, and one when
a report is **Done**. It goes to your account's address, 15 to 20 minutes later, so several things in a short time make
one mail. If you have answered by then, none is sent.

The mail names each report by its [number](#the-number-of-a-report), its kind and when you sent it, says whether it was
answered or is done, and links to it; you may have to sign in. For example: *4W8PM · Problem, sent on 24 December,
14:05 (Europe/Warsaw) · answered*. The time is that of the time zone sent with the report, otherwise UTC. With more
than ten reports it names the ten you sent last and says how many more there are.

It **holds nothing of what you or Support wrote**. No other change of status sends one. On a day with many mails it can
come the next day.

To get none, turn off **Email me about my feedback** at the top of *My feedback*. It holds for all your collections. The
switch is not there if the installation sends no mail. Nobody gets mail about a report sent without signing in, even if
they left an address.

## What becomes of a report

A report you sent signed in has one of these statuses:

- **New**: nobody has looked at it yet;
- **Accepted**: it was read and is on the list;
- **In progress**: somebody is working on it;
- **Waiting on you**: there is a question for you;
- **Fix ready, awaiting release**: the fix is made, and you get it when your installation is next updated;
- **Done**: it is settled. If something was changed, it is in the version you use;
- **Closed without change**: the conversation should say why.

Whoever runs your installation can **write to you** about it, and you can write back, up to 4,000 characters
at a time. What they write comes from *Support*, without a name, and an AI assistant may have written it.
Your answer to a question gives the report back the status it had before.

You can write about a report as long as it is open, also while its fix waits for the update. Once it is done or
closed you can **reopen** it within **30 days**, saying why; it is then new again. The report says until when. After
that, **Send a new report** opens the form with the old one named in it. Reports closed before this was introduced
cannot be reopened.

What you write counts with your reports: at most 30 an hour together. A report sent from a shared page without
signing in has no conversation.

## From a page shared with you

The pages a seller shares by link — an offer's specification, a proposal, a post's preview, a
choice of copies, a trade — carry a small **Report a problem** link at the bottom, in the page's
language, with a **Source code** link to the program's source beside it, and the installation's
[privacy policy and terms](share-links.md#privacy-policy-and-terms) where it has them. Reporting needs no account. You may
leave an email address if you want an answer; it is optional. You may add pictures the same way as inside the app (above).

The same details go with the report as from inside the app, **without an account or a collection**: the
page's address, the app's version, your browser, window size, language, time zone, theme and the page's
last script errors. The one exception is a person who is signed in to Stamporama in the same browser:
their account goes with the report here too. The dialog then says so, shows the account in the list of what
is sent along, and does not ask for an email address.

The link in your address bar is private to you, so it is **not** stored with the report: the address is
kept without its secret part, which leaves only which kind of page it was. The list of what is sent along
shows it that way too.

Without an account you cannot follow the report. The thanks tell you its [number](#the-number-of-a-report) and stay until
you close them: note it if you may want to ask about the report later.

## Where reports go

To whoever runs the instance, never to the Stamporama project: they are listed in the [administrator's panel](admin.md#feedback-reports),
where each gets a status, answers for whoever sent it signed in and, when it becomes one, a link to the issue
tracking it.

## How long a report is kept

A report you sent signed in is kept as long as your account. **When your account is deleted for good, every report you
sent goes with it**: what you wrote, the conversation and the pictures. If the account is closed first and can still be
restored, the reports are kept until then, and come back with it. An issue that a report became is not part of it and
stays.

An administrator can also delete a single report. It is then gone from [My feedback](#my-feedback) too.

A report sent without signing in belongs to no account. To have one removed, ask whoever runs the installation.

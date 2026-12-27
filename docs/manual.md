# Using Relio

Relio keeps your tax documents in one place, works out which reliefs they support, and estimates your Malaysian income tax for the year. When it is time to file, it lists the figures in the order MyTax asks for them. You still file on MyTax yourself.

**Relio gives estimates. It is not tax advice.** Check the figures with LHDN or a licensed tax agent before you file.

To install Relio, back it up or update its tax rules, see the [README](../README.md).

- [Start for the first time](#start-for-the-first-time)
- [Find your way around](#find-your-way-around)
- [Add a document](#add-a-document)
- [Find documents in your email](#find-documents-in-your-email)
- [Add your income](#add-your-income)
- [Claim a relief](#claim-a-relief)
- [Read the estimate](#read-the-estimate)
- [Use the Year page](#use-the-year-page)
- [Add your spouse and children](#add-your-spouse-and-children)
- [File your tax](#file-your-tax)
- [Keep documents for 7 years](#keep-documents-for-7-years)
- [Let AI read a receipt](#let-ai-read-a-receipt)
- [Chat](#chat)
- [See and change the tax rules](#see-and-change-the-tax-rules)
- [Settings](#settings)
- [What the estimate leaves out](#what-the-estimate-leaves-out)

## Start for the first time

1. On **Sign in to Relio**, enter the password chosen during installation. Press **Sign in**.
2. Press **Get started**.
3. Enter your name, date of birth and gender. Only the breastfeeding equipment relief depends on gender.
4. Press **Continue**.

Home then shows how to start: add your income, connect your email or add a receipt. It asks for one thing at a time, such as your marital status. Answer what you can. An unanswered question is never treated as a "no".

### Other ways to sign in

The password always works. The sign-in page shows two more buttons only when the person who installed Relio has set them up:

- **Sign in with Google.** Choose your Google account. Only the addresses listed on the server get in. Anyone else sees "This Google account is not allowed here." To add or remove an address, see [Set up Sign in with Google](sign-in-with-google.md).
- **Sign in with a passkey.** Your device asks for your fingerprint, face or PIN. The button appears once someone has added a passkey, and only when Relio is open at its own HTTPS address. See [what passkeys need](passkeys.md).

To add a passkey, sign in, open **Settings → Safety → Sign-in** and press **Add a passkey**. Type a name for the device, such as "Laptop", and follow your device's prompt. Add one on each device you use.

Everyone who signs in sees the same records, whichever way they signed in.

If a sign-in fails, the page says why in one line. After 10 failed attempts in 15 minutes, of any kind, it asks you to wait.

## Find your way around

On a computer, use the top bar. On a phone, **Home**, **Records**, **Add**, **Income** and **Year** are at the bottom. **Chat**, **Emails** and the gear for **Settings** stay at the top.

| Page | What it is for |
|---|---|
| **Home** | Where your tax stands, the dates coming up, your reliefs, your income and what is still to do |
| **Records** | Every document, by month, with what still needs you first. Income entries are under **All** |
| **Income** | Jobs, side work and other income for the year |
| **Year** | Reliefs, claims, income and filing figures for one tax year |
| **Chat** | Say what you earned or paid, and check what it suggests |
| **Emails** | Review what to keep or look for an email |
| **Add** | New documents and claims, and a way to your income |
| **Settings** (the gear) | Documents, tax return, safety and sign-out |

If you have added your spouse, choose whose tax you are looking at. Choose the year too: the list has every year Relio has tax rules for, from the earliest up to this year, newest first, and a later year once something is recorded in it.

**When Relio was updated.** A page you left open keeps running the version it loaded. When the server has a newer one, a line under the top bar says **Relio was updated** with **Reload**. Moving to another page also loads the new version. Reload before you carry on, so that what was fixed works in that tab too.

**Filling in an earlier year.** Choose the year, even if nothing is in it yet. Home shows that year, and what you add from there goes to that year. A document goes to the year of the date on it, whichever year is open. To bring in a whole year of payslips and receipts from your mailbox, see [Look through another year](#look-through-another-year).

### Long tasks keep going when you leave the page

Some things take a while: keeping many emails, reading documents with AI, searching a mailbox or looking through a year of it, reading a text for rule changes, sending a test file to your backup, and a reply in Chat. Relio does these on the server. Go to another page, close the box or the tab, or reload, and nothing is lost.

![The line that says what Relio is going on with](images/long-tasks.png)

- **A line says what is going on**, under the top bar on a computer and above the bottom bar on a phone, such as "Keeping 20 emails · 12 of 20". It is on every page and in every tab, and only while something runs or has ended and you have not looked yet. The button you pressed shows the same progress.
- **When it ends, the line says how it went**, such as "20 kept · 3 need a password". **See** goes to what it made, and for kept emails **Undo** puts them back. The line stays until you press **See** or the cross.
- **Stop** ends keeping, reading, a search or a check of a mailbox after the one it is on. What was done until then stays.
- **When something fails**, the line stays with what solves it: **Try again**, **Enter the password** or **Turn on AI reading**. One email or file that fails does not stop the rest, and the line says how many failed.
- **When the server restarts part way**, for an update or after a power cut, the task goes on from the one it was on. Nothing is kept or read twice. A reply in Chat is the exception: the line says it was cut off, and **Try again** in the chat answers your message again.
- **Pressing a button twice** starts the task once.

### Home

Home is one page about the tax year you are in and the return you file for it next year.

![Home with where you stand, what is next and the reliefs](images/home.png)

| Part | What it shows |
|---|---|
| **Where you stand** | The tax estimate or the likely refund or amount left to pay. Press **Why a range?** to see what the lower estimate includes. See [Read the estimate](#read-the-estimate) |
| **What's next** | The nearest date and any others in the next 30 days. Press **Show all dates** for the rest of the year's deadlines and filing links |
| **To do** | Press a line to go to the task that needs you |
| **Income** | The total and number of sources. Press the row for monthly pay, bonuses and other income. Future months are lighter. Press a name to check the job or project, or **Manage income** for the overview |
| **Reliefs** | Press the total to see each relief against its limit. Until 31 December you can see how much is left and what using it could save. Press an eligible relief to start a claim. **Show all** opens the rest. A relief with [limits inside](#limits-inside-a-relief) shows each part you used under it with its own bar |

The filing dates come from the tax rules of the year. Relio asks one question at a time in a box between these parts, and you answer it there. For side work it asks how you are paid: choose an answer and press **Save**, and the notice that follows has **Undo**. See [Side gigs and freelance work](#side-gigs-and-freelance-work).

A brand-new Relio shows **Start your tax year** in place of the estimate, with three ways to begin, and the dates.

**To do** comes from the same checks as [Check your year](#check-your-year), without the ones Home already shows elsewhere. Emails found in your mailbox come first. Notices about backups, documents kept long enough and tax rule news are lines in the same list. The first three appear on Home. Press **Show all** for the rest or **Show less** to return to the short list. Informational items appear under **good to know** when there are no tasks. When nothing is open it says "Nothing is waiting."

Until 31 December, **Reliefs** can also show **A way to pay less**: the one idea from [Pay less tax](#pay-less-tax) that saves the most and is not already a bar above it, with a link to all of them. The figures come from your own estimate.

Documents still to sort, receipts with no claim and possible copies are lines under **To do**. Each opens Records where they are.

After a year ends, Home keeps opening on that year until you mark it as filed or its last filing day has passed, as long as it has income, a claim or a document. A year you have filed shows what you filed, the refund to expect or the tax left to pay, and "2026 is filed. Nothing else is due for it."

## Add a document

![The Add page](images/add.png)

1. Open **Add**.
2. Press **Take a photo** or **Choose files**. You can choose several files at once. On a computer, when the receipt or PDF is on your phone, press **Add from your phone** instead. See [Add from your phone](#add-from-your-phone).
3. Open the document in **Records**. Under **What is it?**, choose **Receipt**, **Income**, **Tax payment**, **Money received** or **Other**. **Tax payment** is for proof of tax you paid to LHDN, such as a PCB or CP500 payment receipt. **Money received** is a bank's notice that a transfer reached your account. Relio chooses it by itself when it can read such a notice, in a file you add here or in Chat, and it is [not income until you say so](#side-work-paid-by-bank-transfer).
4. Check **From**, **Date on it**, **Total** and **Tax year**, then press **Save details**. This saves the document details only.
5. For a receipt, check **Tax relief**. A confirmed claim shows, for example, **Counts under Lifestyle · RM 25** or **Not counted · Lifestyle · RM 25**. A line under it gives the reason when there is one, such as "Needs an answer before it counts", "Counts only if it is for your child" or "This relief is at its limit". Press the claim to open it.
   - To start a new claim, press **Claim a relief with this** under **Not used for a relief yet**.
   - If you see **1 suggestion · not counted yet**, check it and press **Confirm**. With two or more, tick the ones that are right and press **Confirm N**. See [Confirm suggested claims](#confirm-suggested-claims).
   - If one receipt covers two reliefs, such as life and medical insurance, open **More**. Under **Covers another relief?**, press **Add a claim**.
   - If you already entered the claim, open **More**, choose it under **Proof for a claim you already entered** and press **Use as proof**. Claims with no document yet are listed first.

For a payslip or EA form, choose the job under **Proof for income you already entered** and press **Use as proof**. If it says **No income entered yet**, press **Add income** first. For an invoice or a statement, the same list also offers the payments of exactly its amount, such as "Freelance design · payment 9 Nov · RM 6,120", so it can be proof for that one payment. A tax payment or anything under **Other** needs nothing more. A tax payment is kept as proof and adds nothing to your tax paid. Enter the amount under [Income](#monthly-tax-deductions-pcb) or [instalments](#instalments-paid-to-lhdn-cp500).

Relio accepts JPEG, PNG and HEIC photos and PDFs, up to 25 MB each. If a PDF contains text, your own server looks for the date and total and fills them in. Check them, because they can be wrong. If the document has a MyInvois QR code, **Check the e-invoice with LHDN** opens the official copy. For a photo or a scanned PDF, type the details yourself or [let AI read it](#let-ai-read-a-receipt).

**Which year it goes to.** A document belongs to the year of the date on it. When Relio can read that date, it files the document there, even if you added it while looking at another year, and tells you. A payslip or EA form read by AI goes to the year the pay is for, so an EA form printed in February still lands in last year. Relio never moves a document after you choose its **Tax year** yourself, or once a claim uses it. If you correct **Date on it**, check **Tax year** too.

Adding the same file twice keeps one copy. Relio opens the one you have, and says whose records and which year it is in. The same bill in two different files, such as the PDF from an email and a photo of the paper, is kept as two documents. Relio marks them as a [possible duplicate](#possible-duplicates) so that the bill is not claimed twice.

**Keep the paper originals too.** Relio's copy does not replace them.

### What a document is proof for

Open a document in Records. Under **Tax relief** and **Income** it lists exactly what it supports, each on its own line: "Counts under Lifestyle · RM 129", "Proof for Freelance design · payment 9 Nov · RM 6,120", or "Proof for" an income in general, such as a job and its EA form. The name of the income is a link to that income on the Income page, so you can check before you decide.

**When a line is wrong.** Press the **×** at the end of the line (**Remove as proof**). The document stops being proof for that claim, income or payment. Nothing else changes: no amount, no claim and no document is removed, and the panel says so with **Undo**, which puts back exactly what was there. There are two things that follow, because they are the same answer:

- **A bank notice that added a payment.** The line says "Removing this also removes the RM 464 payment it added". The payment goes, the notice waits under [Money received](#side-work-paid-by-bank-transfer) again, and **Undo** brings both back.
- **A payslip.** It is no longer counted for that job under [Which payslips you have](#which-payslips-you-have), even if that is the only job you had that month. The pay, tax, EPF and SOCSO you already accepted from your payslips stay as they are: they are your figures. Check the job's card afterwards.

**To move it to the right income**, remove the wrong line, choose the right income and press **Use as proof**. A payslip or EA form is one employer's, so it is proof for one income at a time: while it has one, the list is called **Belongs to another income?**, and **Move it there** takes it off the old income and puts it on the new one in one step. Any other document can be proof for several incomes or payments, and one payment can have several documents.

**Whose it is.** With more than one taxpayer, **Whose is it** moves a document to the other person's records. It leaves behind the claims and income it was proof for.

Relio remembers what you took off: it never links or offers that document for that figure again by itself. Linking it yourself is always possible.

### Documents linked by themselves

Every payment, cost and claim shows its document one press away: the last column of its row is a document icon, which opens it. When a figure has no document, Relio looks through your records for it. It goes by the fields kept from the document, to the sen, and never by a guess:

- **Linked automatically.** There is exactly one document with the same amount whose number is in what you wrote on the figure ("Freelance invoice 000004" and invoice 000004), or failing that exactly one with the same amount, a fitting date and the same payer or shop. An invoice fits a payment made on its date or up to 90 days later, a receipt fits a cost within 3 days, and a receipt fits a claim of the year it is filed under. The row says **Linked to its document automatically** with **Undo** the first time you see it.
- **Possible proof.** Two documents fit equally, or one fits only by amount and date. Nothing is linked. The row names the likeliest one with **Link**, and **Choose another** opens the rest.
- **No document.** Press the paperclip to pick one from Records, the likely ones first, or to add a new one.

A link is evidence only. It never changes an amount, a total or your tax. A document that is already proof for another payment, or a receipt another claim already uses, is offered but never linked by itself. A bank notice is never matched to a payment you typed: it becomes a payment of its own under Money received.

### Add from your phone

When you are at a computer and the receipt or PDF is on your phone, there is nothing to set up:

1. On the computer, open **Add** and press **Add from your phone**. A code appears. You can also open **Settings → Documents → Phone** and press **Show the code**.
2. Point your phone's camera at the code and tap the link it shows. A page opens on the phone. It does not ask you to sign in.
3. On the phone, tap **Take a photo** or **Choose files**. You can choose several at once, and add more after. Each file shows how much of it has been sent, then **Sent**. The line above the list counts them, such as "12 sent, 3 not sent", and a file that was not sent says why under its name. If the connection dropped, tap **Try again** beside that line: it sends every file that did not get through.
4. On the computer, each file appears under the code as it arrives: **Arriving**, then **Added**, or **Already in Relio** for a copy of a file you have. A file that could not be kept says why. The line under the list counts them, such as "11 added, 1 already in Relio, 1 arriving".
5. Press **Done**. Relio opens the document, or Records when there are several. Opened from a claim, they are attached to that claim.

Each file is kept like any other document: for the person and year the computer was showing, then moved to the year of the date on it when Relio can read one. When more than one person keeps records here, the code says whose it is for.

What to know about the code:

- **The phone must be able to open Relio.** Use the same Wi-Fi as the computer, or the same private network such as Tailscale. If the computer has Relio open at `localhost`, a phone cannot reach that, so Relio shows no code and asks you to open it by its network address first.
- **It works for a short time.** Under the code it says how long, such as "Open for 58 more minutes". It lasts while the code stays on the screen, an hour at most. If the computer goes to sleep or the page is closed some other way, it ends within 10 minutes.
- **Closing it ends it.** Press **Stop** or **Done**, or close the box, and the link stops working at once. The phone then says "This link has ended. Open a new one on your computer." Press **Add from your phone** again for a new code. Wait for a file that says **Arriving** before you press: it is still kept if it finishes, but Relio does not open it or attach it to the claim.
- **If it runs out while the box is open**, the box says "This link has ended." with the button **Open a new one**. What the first code took in stays in the list.
- **It can only add.** Someone with the link can send files to Relio while it is open. They cannot see who the records belong to, or open, list or change anything, not even what they sent.
- One link takes up to 30 files, 25 MB each, one at a time. Photos (JPEG, PNG or HEIC) and PDFs, as on the Add page. Two phones can use the same code: each waits for the other's file to finish.

#### Share from any app, without a code

Set this up once and you can share a photo or PDF from any app straight to Relio, with no computer. It is kept like any other document, in the year of the date on it, or the year Relio opens on when it cannot read a date. Until you say what it is for, **Home** counts it under **To do** as a document not read or sorted, and Records lists it under **Needs you**.

![The page after sharing files from an Android phone](images/share.png)

In **Settings → Documents → Phone**, open **Set up sharing from your phone** for the steps. It has buttons to copy what you need. Do the steps on the phone itself. Relio must have an address starting with `https://`.

**Android phone**

1. Open Relio in Chrome.
2. On the right of the address bar, tap **More**, then **Install and create shortcut**, then **Install**.
3. In any app, share a photo or PDF and choose **Relio**. It can take a few seconds.

You can share up to 50 files at once, 100 MB in all. Relio then shows what it saved, what it already had and what it could not keep. They go to the person you last chose in Relio on that phone. If you are signed out, nothing is saved: sign in, then share again.

The phone must be able to open Relio when you share. If you reach Relio over a private network such as Tailscale, keep the phone connected to it.

**iPhone**

An iPhone needs a shortcut, made once in Apple's Shortcuts app:

1. In the **Shortcuts** app, tap the Add button. Tap **New Shortcut**, then **Rename**, and type "Add to Relio".
2. Open **Details**, turn on **Show in Share Sheet** and tap **Done**.
3. In the new action at the top, tap **Any**, then **Clear**. Turn on **Images** and **PDFs**, then tap **Done**.
4. Tap **Add Action** and add **Get Contents of URL**. Paste the address shown in Relio as the URL.
5. In that action, tap **Show More** and choose **POST**.
6. Under **Headers**, add one called **Relio-Key**. In Relio, press **Make a key**, copy the key and paste it as the text.
7. For **Request Body**, choose **File**, then **Shortcut Input**.
8. Add the action **Show Notification** and put **Contents of URL** in it. Tap **Done**.

To use it, share one photo or PDF, scroll down and tap **Add to Relio**. A notification says **Saved to Relio.** or what went wrong.

What to know about the key:

- It can only add documents for the person it was made for. It cannot open or change anything.
- It is shown once. If you lose it, remove it and make another.
- **Settings → Documents → Phone** lists each key with the day it was last used. If you lose the phone, press **Remove** there. Changing the password does not stop a key.

### Find a document

![The Records page](images/records.png)


**The chips.** Pick a filter under the search box to see its records for the year. Each chip shows a count. On a phone, the chips wrap onto more lines. The month headings count the entries in view, including income under **All**. **Added** marks the day a document arrived when it has no date of its own.

| Chip | What it lists |
|---|---|
| **Needs you** | Documents waiting for you. Records opens here whenever there are any |
| **All** | Every document, and your income entries such as pay changes and bonuses |
| **Receipts** | Receipts, whether a relief uses them or not |
| **Payslips** | Payslips, EA forms and other proof of income |
| **Money received** | A bank's notices of transfers into your account, with the payers still to sort above the list. See [Side work paid by bank transfer](#side-work-paid-by-bank-transfer) |
| **Tax payments** | Proof of tax paid to LHDN: what you marked as **Tax payment**, and anything from LHDN that you have not marked as a receipt or as income and that no claim uses |
| **Other** | Anything you marked as **Other** |

A chip with nothing under it is left out. Under **Receipts**, a second row has one chip for each relief your receipts are used for, and **No relief yet**. Press one to see only those receipts, and press it again to see them all.

**What needs you.** A row has a status only when there is something for you to do:

| Status | What to do |
|---|---|
| **Sort this** | Open it and choose what it is under **What is it?**, or [let AI sort several at once](#find-a-document) |
| **No relief yet** | A receipt no claim uses. Open it and press **Claim a relief with this**, or mark it as **Other** if it is not for a relief. Bills you get every month can be [claimed together](#bills-you-claim-the-same-way) |
| **Confirm claim** | A suggested claim is waiting. Open it, check the claim and press **Confirm**, or [confirm several together](#confirm-suggested-claims) on Home |
| **Say what it is** | Money received that nobody has sorted. Open **Money received**, or the Income page, and answer for its payer: side work, pay from a job, or not income |
| **File damaged** | Add the same file again from the original, or restore a backup |
| **Possible duplicate · 2 copies** | It looks like another document you have. Open it and say which to keep. The copies of one bill are listed together and only the first carries this mark, with how many there are. The others say **Another copy**. See [Possible duplicates](#possible-duplicates) |

Payslips, tax payments and documents under **Other** ask for nothing else. A possible duplicate is listed under **Needs you** and also stays under its own chip.

**Tax payments are recognised by who sent them.** A document from LHDN, however the name is written on it ("LHDN", "Lembaga Hasil Dalam Negeri", "HASiL", "Inland Revenue Board"), is listed under **Tax payments** even if you never chose **What is it?**, or chose **Other**. It is not asked to be sorted, on Records or on Home. What you choose wins: once you mark it as **Receipt** or **Income**, or use it for a claim, it is listed as that. Only the tax office's own name counts, alone or with one of its branches, such as "LHDNM Cawangan Shah Alam". A name that only contains it, such as a staff co-operative or a tax agent named after LHDN, is an ordinary issuer and its receipts are receipts. An email that was found as a tax letter is [kept as a tax payment](#go-through-what-was-found) too.

**What a row shows.** Each row leads with who the document is from, then its date and what it is used for, such as the relief. One issuer has one name even when its documents spell it differently, such as "Telco Mobile Sdn Bhd" and "TELCO MOBILE SDN. BHD. (12345-A)", or "LHDN" and "Lembaga Hasil Dalam Negeri": Relio shows the spelling most of them use. When nobody is named on a document, the row says what it is, such as "Receipt", with the file name underneath.

**Search.** Search in **Records** looks through every year. It checks file names, shop names, amounts, the reliefs and income a document is linked to, and the text inside PDFs. It cannot search the words in a photo. A search starts on **All**, and the chips then count what was found.

**Opening a document from elsewhere.** A button or link that leads to a document, such as **Check it** on Home or in Chat, a month's box on the Income page, or the name of the other copy on a duplicate notice, opens it whatever is in view. If it is filed under another year, or belongs to someone else in your household, Records goes to that year and person first. When the person changes, a short notice says whose records are now shown, for example "Showing Farid's records", because the person selector stays on them afterwards. If a search or the bin is in the way, Records leaves it. If the document cannot be opened, Records says why above the list: "This document is in the bin", with **Open the bin**, where you can open and restore it, or "This document was removed", when it has been deleted for good or the link is not a document's address.

A payslip or EA form that [AI has read](#let-ai-read-a-receipt) says what it is on its row, with the tax, EPF and SOCSO taken from that pay, such as "Payslip for December · tax RM 317.50 · EPF RM 770 · SOCSO RM 41.65". The amount on the right is the gross pay, and says so. When the gross pay could not be read, it is the total on the document, which on a payslip is usually what reached your bank.

**Spending by month.** Once a year has three or more receipts with a date on them, a chart of twelve bars, in two rows on a phone, sits between the chips and the list under **Needs you**, **All** and **Receipts**. Each bar is what that month's receipts add up to, and the line above says the year's total and the month with the most, such as "RM 6,420 on receipts in 2026, most in March". Only receipts count, whether a relief uses them or not: payslips, tax payments and documents under **Other** do not, so a month with only those has an empty bar. A receipt is in the month of the date on it, and one with no date is in no bar. A small month is drawn tall enough to see beside a large one, so compare amounts by pressing, not by height alone.

- Press a bar to list only that month. The line above then gives that month's total and number of receipts. Press the bar again, or **Show all months**, to see the whole year.
- Under **Receipts**, choosing a relief chip narrows the bars to that relief.
- The chart is not shown during a search, which looks through every year, or in the bin.

**Read every payslip at once.** With [AI reading](#let-ai-read-a-receipt) on, the **Payslips** chip shows **Read N payslips** above the list when N payslips or other income documents have no pay figures yet, or are payslips read before Relio kept the basic salary and the employer's number. Press it and Relio reads them one after another, the same way as **Read the details for me** on each one, and shows how far it is, such as "Reading 3 of 9". You can leave the page: [Relio keeps going](#long-tasks-keep-going-when-you-leave-the-page), and the line at the top of every page shows the same progress. **Stop**, there or on the page, ends it after the one being read, and the line says how many were not sent. Press the button again to read those. A file that fails does not stop the rest, and the line says what happened when it ends, such as "9 of 12 read · 2 need a password · 1 could not be read", with **See** to open the list:

- **Needs its password.** The file is locked. It is listed under the button with a box for its password.
- **Had no pay figures.** The reading found none. It is listed under the button as not looking like a payslip.
- **Could not be read.** The service gave an error. The button stays, so press it to try those again. After three errors in a row Relio stops and leaves the rest unsent.
- **Was for another year.** It moved to [the year its pay is for](#add-a-document).

Nothing is sent until you press the button, and damaged files and documents in the bin are never sent. Neither is a file whose last reading failed in a way that sending it again cannot change: a locked file, a scan when your AI service reads text only, or a document with no pay on it. Those are listed under the button instead, each with what to do. See [When a document cannot be read](#when-a-document-cannot-be-read).

**Sort many documents at once.** With [AI reading](#let-ai-read-a-receipt) on, the **Needs you** chip shows **Read N documents for me** above the list when two or more documents are still marked **Sort this**. Press it and Relio reads them one after another, exactly as **Read the details for me** does on each one: it fills in what the document is, who it is from, its date and its total, and adds a suggested claim when it recognises a relief. Progress, **Stop**, leaving the page and what happens to a file that fails are the same as for payslips. The line at the end says what they turned out to be, such as "6 of 7 read · 3 claims to confirm · 1 payslip · 1 needs a password".

- **Claims to confirm.** Suggested claims count for nothing until you confirm them. Home lists them together: tick the ones that are right and press **Confirm N**. See [Confirm suggested claims](#confirm-suggested-claims).
- **Payslips.** They are now under the **Payslips** chip, with their pay figures kept.
- **Receipts with no relief found.** They stay under **Needs you** as **No relief yet**. Claim a relief with each, or mark it as **Other**.
- **Needs its password.** The file is locked, and is not sent again until it opens. Open it to [type its password](#files-that-need-a-password).

With one document to sort there is no button: open it. Nothing is sent until you press the button. Damaged files, documents in the bin and documents from LHDN, which [sort themselves](#find-a-document), are never sent this way.

### When a document cannot be read

Relio keeps how the last reading of each document ended: the kind of failure and the day, never anything the document says. So a reading that failed is never silent. Under the **Payslips** chip, below **Read N payslips**, **N pay documents could not be read** lists each one with its file name, one line saying what went wrong, and what solves it. **Open** on each row shows the file itself.

![Pay documents that could not be read, each with why and what to do](images/read-problems.png)

| The line says | What to do |
| --- | --- |
| **This PDF is locked. Enter its password.** | Type the password in the box on that row and press **Unlock and read**. Press the eye to check what you typed. Each file has its own box, because senders choose their own passwords. |
| **This is a scan with no text. *Your service* cannot read pictures.** | The file is a picture of a page, and your AI service reads text only. Press **Read with *another service*** if you have saved one that reads pictures in [Settings](#let-ai-read-a-receipt), or **Enter the figures yourself**. |
| **The AI service was busy and did not answer**, **did not answer in time**, or **refused to read this.** | Press **Try again**. If it keeps failing, **Enter the figures yourself**. |
| **The AI service says this account has no credit left**, **refused your API key**, or **does not offer the model you chose.** | Press **Open AI settings** to put that right, then **Try again**. |
| **The AI service could not make sense of this file.** | Press **Try again**, or **Enter the figures yourself**. |
| **This does not look like a payslip.** | The reading found no pay on it, such as an invoice or a letter kept as income. **Change what it is** opens the document, where you can mark it as something else. **Enter the figures yourself** if it is a payslip after all. **Leave it as it is** keeps it as proof of income and stops listing it, with **Undo**. |
| **Could not find gross pay** or **the month on it.** | Press **Type it in**. Only what is missing is asked for, and the rest stays as it was read. |

**Enter the figures yourself** opens a small form with the file beside it on a computer, or a button to open the file on a phone. Choose the month, type the gross pay, and add the basic salary, tax (PCB), EPF and SOCSO if the payslip prints them. Leave a box empty when it prints none. The figures are kept with that document and count for the month exactly like a payslip that was read: the month shows as found on the Income page and opens this document. The document says **Typed by you**, a later reading does not replace them, and **Undo** takes them away again.

A password you type for one file is tried at once on your other locked files that nothing has been read from, on your own server. So a payslip you kept before its password was known is read as soon as you unlock another file from the same sender, or [save the password](#saved-file-passwords) in Settings. Then **Read N payslips** reads its pay figures.

[Check your year](#check-your-year) in Chat says why too, such as "3 pay documents have no figures read (1 is locked and needs its password, 1 is a scan the AI service cannot read, 1 got no answer from the AI service)".

For the person who runs the server: each failed reading writes one line to the web container's log with the document's ID, the stage it stopped at and the class of the error, such as `reading: document 1c25… failed at ask (APICallError 503): service`. It never holds text, names or amounts from the document.

### Bills you claim the same way

A phone bill or a gym fee arrives every month and goes under the same relief each time. Once you have claimed one, Relio offers the rest in one press. Under **Needs you**, above the list, it says for example "5 more bills from Telco Mobile. Your others are under Lifestyle.", with the button **Claim all 5 under Lifestyle (RM 125)**. If your others were for someone else, it says who, such as "Your others are under Sports and gym, for your spouse." The receipts it covers are still in the list below, without the **No relief yet** mark: the offer is the one thing asking about them.

Relio offers this for an issuer when:

- receipts from it have no relief yet in the year you have open, with a total and a date in that year, and
- every claim you have **confirmed** with a document from that issuer this year is under the same relief and for the same person. If you have none this year, last year's claims are used instead.

After you marry or add a child, Relio no longer knows who those bills are for, so it does not offer them in one press. Open one bill and claim it: the relief is filled in and you choose who it was for. The offer is back for the rest.

Pressing the button adds one claim for each receipt: the same relief, for the same person, for the total on that receipt, with the receipt attached. The claims count at once, like a claim you add yourself. A message then says how many were added, with **Undo** for about 15 seconds. Undo removes exactly the claims that press added and leaves the receipts waiting as before. After that, remove a claim on the Year page as usual.

What is left out:

- **Possible duplicates.** A receipt that is a **Possible duplicate**, or another copy of one, is not in the group or its count. [Say which copy to keep](#possible-duplicates) first.
- **Receipts with no total.** The offer says how many there are. Open each one and type its total, and it joins the group.
- **Receipts dated in another year, or with no date.** A bill is claimed in the year it is dated, so one press never claims a bill whose **Date on it** is in another year than its **Tax year**, such as a December bill filed under the next year, or a bill with no date. The offer says how many there are, for example "1 other is dated in another year, so it is left out". Open it and correct **Date on it** or **Tax year**, whichever is wrong, and it joins the group of the year it belongs to. You can still claim it yourself with **Claim a relief with this**.
- **A receipt that changed in the meantime**, such as one you moved to another year or claimed in another window. It is skipped, the rest are claimed, and the message names it and says why.

Relio never offers this when your claims from that issuer are under two or more reliefs or for different people, when the relief is switched off or does not exist that year, or for the two insurance reliefs, which are [split premium by premium](#how-insurance-is-split). Suggested claims do not count as a pattern until you confirm them.

If the relief has already reached its limit, the offer says so, such as "Lifestyle is already at its limit, so these will not lower your tax", and the button is no longer the highlighted one. You can still press it to keep the receipts with their claims: Relio records the full amounts and applies the limit, as it does for any claim.

One issuer is offered at a time, the one with the most receipts waiting. When you have dealt with it, the next one shows.

When you open a single receipt from such an issuer, **Tax relief** shows, for example, "Other Telco Mobile bills are under Lifestyle". Press **Claim a relief with this** to start with that relief and the person it was for already chosen. You can change both before you press **Add claim**.

### Possible duplicates

The same bill often arrives twice: attached to an email and as a photo from your phone, or downloaded twice. Counting both would claim one expense twice. Relio compares all of one person's documents with each other, whichever year each is filed under, and marks two as a **Possible duplicate** when:

- they have the same total and dates no more than 3 days apart, and are from the same issuer or one of them names no issuer, or
- they are two payslips from the same employer for the same month, unless their pay differs, or the amount paid out differs along with the tax, EPF or SOCSO. Those are two payslips, such as pay and a bonus, and the Income page [adds them together](#two-payslips-for-one-month). Two that differ only in the amount paid out are marked: that is more likely one payslip read twice.

Two documents are never marked when either has no total (or a total of RM 0) or no date, or when their dates are more than 7 days apart. A monthly bill of the same amount is therefore never marked against last month's.

**A regular bill is not a duplicate.** When the same amount from the same issuer is on four or more different dates within 7 days, such as RM 5 parking every working day, Relio takes it as a bill that comes again. Two of its receipts with different dates are then not marked, as long as both fall inside one such stretch of 7 days: the four dates count the two receipts' own. Two receipts with the same date are always marked. Fewer than four dates in a week stay marked, because that is also what one bill kept several times looks like: a bill, its payment slip and a photo dated the 1st, the 4th and the 7th, a bill with a photo dated a day later and a second bill that week, or a weekly fee with a copy dated a day late. A class twice a week is marked for the same reason. Press **They are different** once for such a pair and it is not asked again. The mark follows what is kept now: when a fourth date arrives in the same week the marks on the earlier three clear by themselves, and they come back if one of the four goes to the bin. A document that names no issuer is not part of this, and is compared as before.

**Two different papers are not a duplicate.** Two statements from one insurer for two policies can have the same date and the same total. Relio does not mark two receipts when they show they are two papers:

- **Each has its own number.** When [AI reading](#let-ai-read-a-receipt) finds the number printed on a receipt or statement, such as a policy, certificate, receipt or invoice number, Relio keeps it. Two documents that each have one, and not the same one, are different. Spaces, dashes and capital letters do not matter. The number is only compared and is not shown. A document read before Relio kept this number has none until you press **Read the details for me** on it again.
- **Their claims split the total differently.** When the claims on each document, suggested or confirmed, add up to that document's total, and the amounts are not the same on both, they are different. A statement of RM 2,400 with premiums of RM 900.10 and RM 1,499.90 is not the one with RM 1,100.40 and RM 1,299.60. This needs no second reading, so it also works for documents you already have.

When only one of the two has a number, or only one has claims, they are compared as before. Claims that do not add up to the document's total say nothing either, because an amount misread on one copy looks the same. A mark that is still wrong takes one press: open either document and press **They are different**.

Documents in the bin are not compared, and one person's documents are never compared with another's. A bill kept three or more times, such as one email forwarded several times, is listed together, and you choose in one notice which copies go to the bin.

The same bill filed under two different years is marked too, such as a December bill filed under last year and its photo added in January under this year: claiming it in both years would also count it twice. A search does not change this. A document you found by searching shows its notice even when the search did not find the other copy.

**In the list.** Under every chip, the copies of one bill are listed together, where the newest of them is by date. Only the first row carries the mark, with the number of copies: **Possible duplicate · 4 copies**. The rows under it are set in a little and say **Another copy**. The number is that document and every copy its own notice lists, also one filed under another year, which is not in the list you are looking at. Each document has its own list of copies (see **Which documents are copies of one bill** below), so with photos of a bill of the same amount paid every day that name no issuer, such as parking, several rows carry the mark, each with its own number, and each has under it only the copies its notice lists.

Open any of the copies. A notice at the top names the other copy by who it is from, its date and its amount, and says whether it is a photo or a PDF and when it was added. If the other copy is filed under another year, it says which, such as "filed under 2025". Press the name to open the other copy and compare. Records goes to its year, and leaves the search, if that is needed to show it. Then choose:

- **Keep this one** moves the other copy to the [bin](#remove-a-document). A claim that was only suggested because of the other copy is removed with it. Claims you confirmed and claims the copy you keep also proves are not touched. If the other copy is dated another day, the notice says so above the buttons, such as "The other copy is dated 4 Oct; this one is dated 1 Oct. It may be a separate bill", so check before you press.
- **They are different** keeps both, and Relio does not ask about these two again.

If the other copy is already used for a claim you confirmed and this one is not, Relio does not offer to bin the claimed copy. The notice names the relief and offers **Move this one to the bin** instead. If both copies are used for confirmed claims, nothing can be binned in one press: the notice names both reliefs, so you can open each copy and remove the claim that should not be there. You can still press **They are different**.

**Which documents are copies of one bill.** Copies can be tied through another copy: a bill dated the 1st, a photo of it dated the 4th and its receipt dated the 7th are three copies, though the first and the last are more than three days apart. The notice on any of the three lists the other two. A document is never listed as a copy of the one you have open when:

- you said the two are different, even if a third document looks like both,
- their dates are more than 7 days apart, however many copies lie between them, or
- they name two different issuers. A photo that names nobody can be a copy of either, and does not make the two copies of each other,
- they show they are two papers, by their own numbers or by how their claims split the total (see **Two different papers are not a duplicate** above), or
- they are receipts of a [regular bill](#possible-duplicates) with different dates: the same amount from the same issuer on four or more dates within 7 days that include both.

So each document has its own list. With a month of RM 5 parking photos that name no issuer, one for every day, the photo of the 10th lists the ones from the 3rd to the 17th and no others, and the month is never one group. When the receipts name the operator, none of them is marked.

**Three or more copies.** The notice says how many times the bill may be kept, such as "This may be kept 4 times", and lists every other copy, each with who it is from, its date, its amount, whether it is a photo or a PDF and when it was added. A long list scrolls inside the notice. Nothing is hidden. **Open** beside a copy opens it to compare. Each copy has a tick box, and only ticked copies go to the bin:

- A copy dated the same day as the document you have open is ticked for you. A copy with no date is ticked too.
- A copy dated another day is not ticked, and says why: "Not ticked at first: dated 4 Oct, may be a separate bill". Tick it yourself if it is the same bill. With photos of a bill paid every day nothing is ticked, so nothing goes to the bin unless you choose it.
- The button says exactly what it does: **Keep this one and move 3 to the bin**. Either all the ticked copies move or none does, each with the claims that were only suggested for it. Copies you did not tick stay, and the notice then lists only those.
- With nothing ticked the button cannot be pressed, and the notice says to tick the copies that are the same bill or to press **This one is different**.
- At most 20 copies go to the bin in one press. With more ticked, the button cannot be pressed until you untick some. Do the rest in a second press.
- **Undo**, shown after the press, brings back exactly the copies that press moved, with their suggested claims.
- If exactly one other copy is used for a claim you confirmed, it is the one kept. The notice lists it first with its relief, without a tick box, and the button is **Move this and 2 other copies to the bin**: the copy you have open and the ticked copies go, and the claimed one stays. Copies are ticked when they have the same date as the claimed copy. If the copy you have open is dated another day than the claimed one, the notice says both dates. A copy that is not a copy of the claimed one has no tick box and stays.
- If two or more copies are used for confirmed claims, nothing is binned in one press. The claimed copies are listed first, each with its relief. Open each and remove the claim that should not be there.
- **This one is different** says the document you have open is a different bill from every copy listed, ticked or not, in one press. The other copies are still compared with each other, and stay marked only if they still look alike without it: when the one you took out was the only tie between two others, such as the middle one of three dated days apart, those two are no longer marked.

If the copies changed while the notice was open, for example you said in another window that one is different, or corrected its total, the press moves nothing and says "These are no longer copies of each other. Reopen the document." Relio checks every copy against the list of the document that is kept before it moves anything.

**Suggested claims on a possible duplicate.** When both copies were read, each may carry the same suggested claim, and confirming both would count one bill twice. Such a claim **cannot be confirmed anywhere** until you have said which copy to keep, or that the two are different:

- On Home, on the Year page and in [Chat](#chat) it is under **Check these** with "Possible duplicate". It cannot be ticked, and its button is **Check it**, which opens the document, where the notice above lets you settle it.
- Inside the document, under the notice, the claim cannot be ticked or confirmed either. It says "Say which copy to keep above."
- Opening the claim shows the same warning with **Open the document**. You can still change the claim and press **Save**, or remove it. It stays a suggestion.

Once it is settled, the claim can be ticked and confirmed everywhere, and a claim that was only suggested for the binned copy is gone. A claim you add yourself to such a document still counts straight away: only confirming a suggestion waits.

Each action is followed by a message with **Undo**. While the document stays open, the message is at the top of its panel and stays until you close the panel, so it can be reached with the keyboard and a screen reader. After **Move this one to the bin**, which closes the panel, it is a notice at the top of the page for about 10 seconds. Undo brings the copy back from the bin with its suggested claims, or forgets that you said the two are different. The suggested claims come back even if you switched their relief off in the meantime. After a press that settled several copies, one Undo puts back exactly what that press did: every copy it moved to the bin, with their suggested claims, or every pair it marked as different. After that, a binned copy can still be [restored from the bin](#remove-a-document) for 30 days, without its suggested claims.

### Remove a document

Open it and press **Move to bin**. It stays in the bin for 30 days and is then deleted for good. To get it back, press **Open the bin** in Records, open the document and press **Restore**. A claim does not count a receipt in the bin as its proof.

## Find documents in your email

This is optional. Relio can look through a mailbox every hour for payslips, receipts, donations, insurance and tax statements, then ask which to keep. A bank's notices of money received are [left for you to add by hand](#money-received-from-a-bank). It works with any mailbox that allows IMAP.

1. In **Settings → Documents**, press **Email** to connect your first mailbox. If you already have one, open **Email** and press **Connect another mailbox**.
2. If you have added your spouse, choose whose mailbox it is. What it finds goes to that person's records.
3. Enter the email address. Relio suggests the mail server. Correct it if your provider uses another one.
4. Enter the password and press **Connect**.

![Connecting a mailbox](images/email-connect.png)

**Gmail** needs a password made just for Relio, called an app password. Turn on 2-Step Verification in your Google account, [make an app password](https://myaccount.google.com/apppasswords) and paste it into Relio. Google may not offer one for work or school accounts, or with Advanced Protection. It stops working when you change your Google password.

The first check goes back to 1 January of the year you connect the mailbox, and from then on Relio follows new mail. A full mailbox can take several hourly checks. When something is found, Home says how many emails there are to look at, first under **To do**. For mail from before that, see [Look through another year](#look-through-another-year).

### Look through another year

To bring in an earlier year, open **Settings → Documents → Email**, choose the year under **Look through another year** and press **Look through 2025** (the button names the year you chose). When only one year is left to choose, there is just the button.

![Looking through another year, with its progress under the button](images/email-year.png)

- **One press covers every connected mailbox**, yours and your spouse's. What is found in a mailbox goes to the person it belongs to.
- **Only that year.** Choosing 2023 goes through mail received from 1 January to 31 December 2023, and not 2024 or 2025. The days are Malaysia's, whatever clock your mail server keeps. Start as many years as you like, one after another. The list has every year Relio has tax rules for, up to this year, that some mailbox has not been through. This year is on it only for a mailbox connected in a later year.
- **It takes a part with each hourly check**, after the new mail, so a long year never holds up today's email. Stopping the server or losing the connection loses nothing: the next check goes on from where it stopped, and an email already found is never listed twice.
- **Progress** is under the button, one line for each year: "2025: reached March", or with several mailboxes "2025: 1 of 2 mailboxes done, the other reached August". Finished years are listed as "2025, 2024: looked through". **See what was found** opens the emails to go through. A mailbox that cannot be read says why in the list of mailboxes. When its password was refused, "Waiting for" and its address are shown under the progress with **Enter the password**. The other mailboxes carry on.
- **The first part starts at once**, and [the line at the top of every page](#long-tasks-keep-going-when-you-leave-the-page) says so: "Looking through your 2025 email", then how many emails were found. **Stop** there takes the year back off the list, so it is offered again. What was found until then stays to go through.
- **Pressing again does no harm.** A year that is running or done for a mailbox is not started again for it.
- **A mailbox you connect later** has not been through the years you started before. Those years are offered again, and pressing starts them for the new mailbox only.
- **With [AI reading](#let-ai-read-a-receipt) on**, each email that looks like a payslip, receipt or statement is sent to your AI service to sort, as with new mail. A year of email can be many of them, so the line under the button says where they go.

Nothing found counts until you keep it and confirm its claims, the same as with new mail.

### Go through what was found

Open **Emails** in the top bar or press the email reminder under **To do** on Home. They are grouped by what they are, such as payslips or insurance, and everything starts ticked. When some are from another year than this one, each year has its own heading, newest first, and its own groups and totals, and a receipt's date shows its year. Emails from two years are never in one group.

When more than one year is waiting, each year's heading has a tick box and says how many emails it holds. Only the newest year is open. The others are folded to one line that lists what is inside, such as "Payslips 12, Insurance 3". Press a heading to open or fold it.

![Emails found, grouped, with one button to keep what is ticked](images/emails.png)

1. Untick what is not for tax. The box beside a group's name unticks the whole group, and the box beside a year unticks the whole year. To check an email first, press it to see its text and files.
2. Press the button at the bottom. It says how many it will keep and how many it will set aside. With several years waiting it covers all of them, folded or not, and says so: "Keep 366 from 3 years", or "Keep 45 from 2026, set aside 321" when only that year is ticked.

- **Kept** emails go to Records: the attached files, or a PDF of the email if there are none. Each file goes to [the year of the date on it](#add-a-document), not the year the email arrived, so a December payslip sent in January is filed under December's year. This needs no AI. With [AI reading](#let-ai-read-a-receipt) on, Relio then also reads the kept files and says how many claims it found. Nothing counts until you confirm it. You do not have to wait: the button shows how far it is, such as "Keeping 20 emails · 12 of 20", and [Relio keeps going when you leave the page](#long-tasks-keep-going-when-you-leave-the-page). The files of an email found as a tax letter, such as a PCB confirmation or a CP500 notice, are kept as **Tax payment**, so they need no sorting and are never offered as a claim. If a kept file is the same bill as a document you already have, it shows as a [possible duplicate](#possible-duplicates).
- **Set aside** emails move to the bottom of the page for 30 days. Open one and press **Bring back** if you change your mind.
- **When it ends**, the line at the top of every page says how it went, such as "20 kept · 3 need a password · 4 claims to confirm", with **See**. An email that is no longer in the mailbox, or one that could not be fetched, is counted there and stays on the list. The others are kept all the same.
- When files go to another year's records than this one, the line says how many went to each: "12 files to 2025, 30 to 2026".
- **Undo**, in that line, puts the kept emails back on the list and moves their files to the bin. It still works after you have been to other pages. Emails you set aside have their own message with **Undo**.
- **Skip this sender**, inside an email, sets aside everything from that address, now and later. To undo it, open **Settings → Documents → Email**, press the mailbox and choose **Show again**.

### When something was missed

The hourly check goes by signs in the sender, subject and file names, so an email that shows none of them is passed over: a payslip sent as "Monthly statement" with a file named by a staff number, for example. You do not have to download it and add it by hand. Relio can look for it in your mailboxes, in **every** folder, including the archive, Spam and Trash that the hourly check leaves out.

**A payslip for a month that shows as missing.** On the job's card on the Income page, press **Look in my email** beside "Missing: …". With several months missing the button is **Look for all 3 in my email** and covers them in one go. The same search opens from **Payslips missing** under **To do** on Home and in [Check your year](#check-your-year). Relio goes by the payslips of that job you already kept: who sent them, how their subject and files are named, the month written the ways payroll systems write it (May 2026, Mei 2026, 05/2026, 2026-05), and the weeks after the month in which such an email arrives.

![A search for Juniper with three payslips selected](images/email-look.png)

1. Look at the list. Each row shows the sender, the date, the subject and the names of the attached files. Only emails from the same sender that are named like your other payslips are ticked. Press a row to read the email before you decide.
2. Tick or untick, then press **Keep N**. The emails are kept like any other: their files go to Records and are read, and the month fills in on the Income page. You can close the box at once: [Relio keeps going](#long-tasks-keep-going-when-you-leave-the-page), and **Undo** in the line at the top of the page puts everything back. A search works the same way. If you close the box while it is looking, the line says how many emails it found, and **See** opens them.

- **Set aside earlier** marks an email you set aside before. Tick it to keep it after all.
- **Already in Records** marks one that is kept but was not read as a payslip, with **Open** to go to its file. Press **Read the details for me** there.
- **Nothing found** says where Relio looked, such as "Looked in 9 folders in 2 mailboxes", and offers **Search by sender or subject** and **Add the file**. If you have the PDF, dropping it on Add or into Chat always works.
- A mailbox Relio can no longer sign in to is not searched. The list says so, with **Enter the password**.

**Anything else.** At the bottom of the email page, open **Look for an email**. Type the sender, the subject or a word from the email, choose a month if you know it, and press **Look**. The same list appears, with nothing ticked.

**A link to the email.** If you have the email open in your webmail, copy its address from the browser and paste it into the same box. Relio goes straight to that email: the row says **Found in** and the mailbox, with the date, the subject and the attached files, and **Keep 1** keeps it. Paste several links at once, one to a line, and they are found together and kept with one **Keep N**. This is the quick way to bring in a handful of bank notices: a kept notice of money received goes to [Money received](#money-received-from-a-bank) on the Income page, where you say who paid.

- **A Gmail link** works whichever view you copied it from (inbox, a search, a label). Which Google account the link was opened in does not matter: Relio asks each connected Gmail mailbox, and the first that has the conversation shows it. A conversation with several emails lists each of them.
- **A Roundcube link** (the webmail of most hosting companies) to one email works for the connected mailbox on the same site, or for your only mailbox that is not Gmail.
- A Gmail search link without an email in it is searched by its words.
- Relio never opens the link. It reads the number of the email from the link itself and asks your mail server for that email.

The same box is on the **Add** page as **Paste an email link**, and in **Chat**: paste nothing but the link into the message box and the send button becomes **Fetch this email**. The link is not sent as a message. With a few words beside the link, such as "add this payslip", Chat fetches and keeps the email itself: see [Email in Chat](#email-in-chat).

When a link leads nowhere, one line says why, and you can search by sender or subject in the same box:

| It says | What it means |
|---|---|
| That link does not point to one email. | It is the address of a list or of some other page. Open the email itself and copy the address again. |
| No connected mailbox can open that link. | It is a Gmail link and no Gmail mailbox is connected, or it is from a webmail Relio has no mailbox for. **Connect a mailbox** is beside it. |
| The email in that link was not found in your mailboxes. | It is in a mailbox that is not connected, or it was deleted for good. |

**So that it is not missed next month.** When you keep an email Relio would not have recognised, it offers once, right after keeping: **Always pick up mail like this from** that sender. Press **Always pick up** and the hourly check lists that sender's mail from then on, when its subject has the same words, whatever the files are called. To stop it, open **Settings → Documents → Email**, press the mailbox and choose **Remove** under **Senders you always pick up**. It is never offered for a bank's notice of money received, since most of those are not income: look for such a notice here when you want one, and keep it.

A search is shown only to you. Nothing in it goes to an AI service until you keep an email, and what you type is not written to any log. One search shows at most 50 emails.

### Money received from a bank

**Relio does not collect a bank's notices of money received from your mailbox.** Most money that reaches an account is not income: a refund, someone paying you back, a gift, a loan, or your own money moved between accounts. Collected by themselves, such notices fill the list with transfers that have nothing to do with tax. So a credit advice, "has been credited to your account", an incoming DuitNow or IBG and the like stay in your mailbox, both at the hourly check and when you look through another year. Payslips and tax letters are still found as what they are.

When a transfer is income, such as pay for part-time or freelance work, add it yourself. Either way takes a moment:

- **Add the bank's notice.** Save its PDF, or a screenshot of the email, and add it under **Add**, in **Chat** or [from your phone](#add-from-your-phone). Relio reads it as money received and asks on **Income** what the money is. See [Side work paid by bank transfer](#side-work-paid-by-bank-transfer).
- **Type the payment.** On the side work's card on **Income**, press **Add a payment** and enter the day and the amount.

Relio collected these notices for a short time. Any that were still waiting on your list of emails when that ended were taken off it. Those you had kept or set aside, their documents in Records, and transfers you had already sorted were left as they were.

### Files that need a password

An email marked **Locked** has a file that needs a password. Each sender chooses its own, so Relio asks for each file:

1. Press the email. Its text is shown under the files, and may explain how the password is made.
2. Type the password under the file and press **Unlock**. Press the eye to check what you typed.

![A locked file in an email, with its own password box](images/email-locked.png)

If the same password opens other files, Relio opens those too and says how many. It also tries it on new emails and on locked files you add later. Passwords are stored encrypted, and you can [see, add and remove them](#saved-file-passwords) in Settings.

You can keep a locked file without its password, but Relio cannot read it. The file in Records stays locked, so you still need the password to open a download elsewhere.

For a locked file already in Records, open it and press **Read the details for me**. Relio asks for the password there. A locked payslip is also listed under the **Payslips** chip with a box for its own password: see [When a document cannot be read](#when-a-document-cannot-be-read). **Read N payslips** and **Read N documents for me** skip a locked file and tell you at the end, so that each password is asked for at its own file.

### Saved file passwords

Open **Settings → Documents → File passwords**. With no saved passwords, this opens **Add a password**. Otherwise you see the saved passwords for each person.

- **What each one is for.** A row says what the password opens, such as "Opens 11 payslips from Contoso Sdn Bhd" or "Opens 3 files", and when it was last used. "No kept file needs it" means it has only opened files in emails, or files that are deleted now. One saved before Relio began counting shows the day it was saved until it opens a file again, and then "Opens at least 3 files".
- **A long list** shows each person's first five. Press **Show N more** under them for the rest.
- Press the eye to **Show** one password and the crossed-out eye to **Hide** it again.
- The bin icon (**Remove**) stops Relio trying it. Your files are kept locked, exactly as they arrived, so nothing becomes unreadable: what Relio already read from them stays, and it asks for the password again the next time it reads a file that needs it. The message names what was removed, and **Undo** in it puts it back. After that it is deleted for good within a day.
- **Add a password** saves one before its files arrive, for example before you connect a mailbox full of locked payslips. With a spouse, choose whose files it opens. Relio says "Already saved" if it has it.

To change a password, remove it and add the new one.

**With or without AI.** Relio first picks likely emails by their sender, subject and file names, on your own server. With AI reading on, only those are sent to the service to sort, with their text and the text of their attachments. It drops receipts that fit no relief. A payslip whose file is locked is listed even when the service sees nothing in it, because the service cannot see into the file. Without it, every likely email is listed, so expect more that do not matter.

**What Relio does to your mailbox.** It only reads. It does not mark emails as read, move, delete or send them. The hourly check skips Spam, Trash, Drafts and Sent. Only a [search you start yourself](#when-something-was-missed) looks in Spam, Trash and Sent too. The password is stored encrypted. An app password itself allows more than reading, so remove it in your Google account if you stop using it.

**A work mailbox** may belong to your employer. Check that they allow this, above all with AI reading on, because an invoice to a client can look like a receipt.

If the password stops working, Home says so under **To do**. In **Settings → Documents → Email**, press **Enter the password** beside the mailbox. **Disconnect** deletes the password and the emails still waiting. What you kept stays.

## Add your income

Open **Income** in the bottom bar on a phone or the top bar on a computer. The overview shows the year's total, then ongoing jobs, past jobs, side work and other income. Press a name here, under **Income** on Home or on Year to go straight to that job or project. **Back to overview** returns to the list.

Press **Monthly breakdown** to see pay, bonuses and other income by month. If only a yearly total is available, Relio leaves out the chart.

Press **Add income** and choose **A job**, **Freelance or side gigs** or **Other income**. You stay on the page after saving, so you can add the next one straight away.

**A job from your payslips.** When payslips have been read and belong to no job you have recorded, Relio offers the job instead of an empty form, on Home and on the Income page under **From your payslips**. It names the employer and says what it found, such as "9 payslips, Jan to Sep 2026 · RM 54,000 so far". Press **Add as a job**. Nothing counts until you press.

- The job starts in the month of its first payslip, in whichever year that is, and is left open.
- The payslips are attached to it, and its pay, pay changes, bonuses, PCB, EPF and SOCSO come from them, as in [Pay and bonuses from your payslips](#pay-and-bonuses-from-your-payslips). A year with every month read also gets its totals, as in [Use the payslip totals](#use-the-payslip-totals).
- Months with no payslip stay visible as missing. See [Which payslips you have](#which-payslips-you-have).
- Payslips are grouped by the employer's tax or EPF number, or by its name when there is no number. Two employers are two offers. A payslip that fits a job you already have is offered to that job, not as a new one.
- The notice that follows has **Undo**, which removes the job and frees the payslips. If the payslips changed since the offer was shown, Relio says so and adds nothing: look at the offer again.

To type the job yourself, press **Add income another way**.

![Income overview, job details and payslips](images/income.png)

### Your job

1. Enter the employer.
2. Under **From**, enter the day you started. If that was before this year, 1 January is enough.
3. Enter your monthly pay before deductions. You can leave it empty and add it later, but the estimate will be too low until you do.
4. Add any bonuses, and tick **I no longer work here** if you have left.

Part of a month is counted by the day. If you start on 16 June, June counts as 15 days of pay out of 30.

### A promotion or pay change

A promotion at the same employer is a pay change, not a new job.

- **While adding the job**, press **Add a promotion or pay change**. Enter the day the new pay starts and the new monthly amount. Relio shows the dates each pay covers, such as "1 Jan to 30 Jun".
- **Later**, press **Pay changed** on the job's card.
- **From your payslips.** Once AI has read them, the card offers the change by itself. See [Pay and bonuses from your payslips](#pay-and-bonuses-from-your-payslips).

### Pay and bonuses from your payslips

Once [AI has read](#let-ai-read-a-receipt) a job's payslips, Relio works out what they show for the year: each monthly pay with the month it starts, and each bonus. If your records already say the same, the card says nothing. If not, the job's card shows one short list under **From your payslips**, for example:

- RM 5,000 a month from January · Recorded
- RM 6,200 a month from July · Replaces RM 5,000
- Bonus RM 8,000 in March · New

**Recorded** lines are already in your records and are listed only so the year reads whole. **New** lines are missing from your records. **Replaces** names the amount you entered that the line would take the place of, so nothing you typed is changed unseen. When a monthly pay offered is more than the basic salary printed on those payslips, the list adds "Monthly pay includes allowances", since the basic salary is often the figure people type.

Press **Use these** to record every New and Replaces line in one go: pay lines are added or corrected with their start dates, a pay line the payslips contradict is taken away, and each bonus is added on the last day of its month. Nothing changes until you press. A message then says what was recorded, such as "2 pay lines and 2 bonuses, for Contoso Sdn Bhd", and offers **Undo** for about 10 seconds, which puts the job's pay lines and bonuses back exactly as they were. If you changed the job's pay in between, Undo is refused and says so, and nothing is put back.

To take only some of the lines, press **Choose which**, untick the ones to leave out, then press **Use these**. A line you leave out keeps the pay recorded for its months. You can still use **Pay changed** and **Bonus** yourself at any time.

**What counts as a pay change, and what as a one-off.**

- **A pay change is permanent** when the new pay holds for **two payslip months in a row** or more. It starts at the first month a payslip shows it. If the payslip before it is missing, the change may really have started earlier: change the date on the pay line afterwards if so.
- **One month that differs and then goes back is a one-off.** If it paid more, the amount over the usual month is offered as a bonus. If it paid less, such as unpaid leave or the part month a job starts or ends with, it is ignored: it is not a pay cut.
- **A job that started in the middle of a month** paid only part of that month. Relio takes that month as the same monthly pay as the months after it, so the pay line starts on the job's first day, such as "RM 3,200 a month from 17 Aug", and corrects the pay you typed for the job as one line.
- **The latest month alone is never enough.** A higher latest payslip could be a rise or a bonus, so Relio says nothing until the next payslip shows which. Two cases are clear at once: the payslip prints a basic salary that did not change, so the rest is a bonus; or no more payslips are coming, because the year is over or you left the job, so the extra counts as a bonus in that year either way.
- **Relio compares the basic salary** when most of the job's payslips print one, because it stays the same while the pay before deductions moves with overtime and bonuses. The amount offered for a pay line is still the **usual pay before deductions** of those months (the middle one), not the basic salary, since allowances are income too.
- **Without a basic salary** it compares the pay before deductions, and treats months within 2% of each other, or RM 50 if that is more, as the same pay. A little overtime is not a pay change.
- **Extra pay is offered as a bonus** only from a tenth of the usual month's pay (and never under RM 100), and only when it stands out from how much that job's months move anyway. Overtime that changes every month is not offered as a bonus every month.
- **A bonus on a payslip of its own** is added to that month's pay slip first (see [Two payslips for one month](#two-payslips-for-one-month)), so it is seen as that month's extra pay.
- **A bonus you already recorded in that month** is not offered again: one of about the same amount, or several that add up to it. One recorded that month for a different amount is offered as a correction, and the line says what it replaces.
- A month whose payslips [disagree](#two-payslips-for-one-month), or whose payslip shows no pay before deductions, is left out. With two jobs, each is compared with its own payslips.
- It says nothing once the EA form's total is in use, because your monthly pay and bonuses are no longer counted then. [Using the payslip totals](#use-the-payslip-totals) does not stop it: those fill in only tax, EPF and SOCSO, and your income is still worked out from your pay lines and bonuses.

**When the pay is different every month.** Pay that moves a lot from month to month, such as commission, has no monthly pay to find, so Relio lists no pay lines for that job. Instead, once the job has three payslips and what they add up to is not what your records give for the same months, the card shows one line under **From your payslips**, such as "Payslips so far: RM 41,200. Typed pay gives RM 40,000 for those months." It says "so far" until no more payslips are coming.

Press **Use payslip amounts** to record each of those months as it was paid: every payslip month gets a pay line of its own, and the months without a payslip keep the pay you typed. The card shows those months as one row with what they add up to, such as "January to November, Month by month, RM 54,250". Press the row to list each month, and press a month to change it. Any three or more pay lines that each cover one whole month are shown this way. A message offers **Undo** for about 10 seconds, which puts the job's pay lines and bonuses back exactly as they were.

- **Only months with a payslip are compared**, payslips against your pay lines for those same months, so a year that is still running is never compared with a whole year.
- **It says nothing within 2%** of what your records give, or RM 50 if that is more. This is the same margin that makes two months the same pay.
- **It needs three payslips.** Two that differ could be a pay rise or a one-off, and the list of pay lines handles those once the third arrives. The line and the list are never shown together.
- **A bonus you recorded in one of those months** is part of what your records give, and the line then says "Typed pay and bonuses give". It stays a bonus: only the rest of that month's payslips is recorded as its pay, so nothing is counted twice. A month recorded this way is not offered as a bonus later either.
- **When the next payslip arrives**, the line comes back if the totals are apart again, and pressing records only the new month.
- **A part month** the job starts or ends with is left as it is, and so is a job with no monthly pay entered yet: enter one first.
- It says nothing once the EA form's total is in use.

### A bonus

Press **Add bonus** under **Pay and bonuses** and enter the date it was paid, or take it [from your payslips](#pay-and-bonuses-from-your-payslips). It counts in the year it was paid, so a bonus paid on 1 January belongs to the new year. This is true even if you have left the job.

### When you change jobs

1. Press **I left this job** on the old job's card and enter your last day.
2. Press **Add income**, then **A job**, and enter the new employer.

If the two jobs overlap, both count for those days. The old job stays in your records, and Relio will ask for an EA form from each employer. If you have two jobs at once, add each one. Relio adds them together.

### Side gigs and freelance work

Choose **Freelance or side gigs**. Say what you do and how you are paid for it. One entry can hold payments from any number of clients. Add a second entry if you do a different kind of work.

**How are you paid for it?** Relio asks this once for each entry, and your answer decides the tax form. It asks how the money reaches you, not how often:

| Answer | What it means in Relio |
|---|---|
| **On a payroll**: the payer gives you payslips or an EA form | It is a job: employment income, Form BE. Relio turns the entry into a job |
| **As a freelancer, gig worker, seller or agent**: you invoice, or are paid per job or commission | A business: business income, Form B. A loss comes off your other income |
| **A one-off or occasional payment**: not work you carry on | Other income, Form BE |
| **Ongoing work that I do not treat as a business** | Other income, Form BE |

LHDN's guidance puts freelance, gig and commission work on Form B, and payroll work with an EA form on Form BE. Relio follows your answer and never changes it. Ask LHDN or a tax agent if you are unsure.

- **Until you answer, the form is not decided.** Home, the Year page and the check of your year say "Form BE or Form B", name the entry it depends on, and link to it with **Answer**. The date shown is the one for Form BE, the earlier of the two. The year cannot be marked as filed until you answer.
- **Side work recorded as "regular" before this question existed is asked once.** Until you answer it, its figures stay as they were, including a loss that came off your other income, and no form is taken from it.
- **Where Form B is shown, Relio says why**: "Form B because Deliveries is marked as a business", with **Change**, which opens that entry. The due date beside it is the one for Form B.
- **Change the answer** under **Edit** on the entry's card at any time. Nothing is deleted when you do, and choosing the earlier answer again brings back the same figures.
- **On a payroll** turns the entry into a job when you save. Its payments are kept as pay received on their dates, and a total typed for a year is kept as that year's pay. Costs are kept but no longer count, because a job has none. The notice has **Undo**, which makes it side work again exactly as it was. If some of its payments were accepted from bank transfers, Relio says so and does not convert it: take those transfers back first, or add the job as a new income. When you are adding new side work and choose this answer, Relio sends you to **Add a job** instead.
- **A chat never decides this.** Side work added from a chat is marked as a business only if you said so there. Otherwise Home asks you.

Then choose how to enter the money:

- **Each payment and cost**: a date, an amount and, if you like, what it was for. Relio takes the costs off the payments. Use **Add payment** and **Add cost** on the card as the year goes on. Write the invoice number in what it was for, and Relio [links the invoice by itself](#documents-linked-by-themselves). Each row ends in its document, or in a paperclip to attach one.
- **I only know the total**: one figure for the year, after costs.

If you enter both, the total is used and the card says so. Press **Use payments and costs** to go back to them.

What to know:

- **A business** is filed on Form B, which is due later than Form BE: Relio shows the date from the year's rules. Date a payment on the day you finished or billed the work, or the day you were paid if that came first.
- **One-off work, and ongoing work you do not treat as a business,** are added to your other income. They do not move you to Form B. Use the day you were paid. For a one-off, Relio also asks why it was a one-off. The reason is optional and is kept with your records in case LHDN asks.
- **Costs** are only what you spent to earn that income. Use the day you were charged.
- **The date decides the year.** A payment dated in another year counts in that year.
- **If costs are more than payments**, you made a loss. A loss from a business comes off your salary and other income of the same year. A loss from anything else counts as zero: costs then only bring that income down to nothing. If you change a business with a loss to another answer, the form says that the loss stops counting. The costs stay on the entry and count again if you mark it as a business.
- To record a loss from a business, enter each payment and cost. A yearly total cannot be below zero.
- **Equipment is not a cost.** A laptop, camera or other thing you keep using is claimed another way (capital allowance), which Relio does not work out. Entering it as a cost makes the loss too big.
- **What is left of a loss** after it uses up the year's income can be set against business income in later years. Relio does not do this for you, so keep the figure.
- If you have no amounts yet, save it without any. Relio will ask later.

**A one-off job paid in phases.** Keep it as one entry and add each phase as a payment on the day you were paid: press **Add a payment** on its card. The name is filled in as "Phase 1", "Phase 2" and so on, and you can change or clear it. Costs go in the same way, on the day you were charged. A transfer from the client that you [marked as income from this work](#side-work-paid-by-bank-transfer) is a row in the same list and opens its document, so it is not typed again.

- **Each year counts only what was paid in it.** A job paid in November 2025 and March 2026 is listed in both years, each with its own sum, and nothing is shared out between them. When it has amounts in more than one year, the card adds a line such as "RM 3,000 in 2025 · RM 5,000 in 2026 · RM 8,000 in all".
- **It stays a one-off in every year.** You answer **A one-off or occasional payment** and give the reason once, for the entry. Payments falling in two years do not ask again or change that. Whether LHDN sees it the same way is for you to judge, which is what the reason is for.
- **A phase agreed but not yet paid is not income yet.** Add it when the money arrives.
- **Total for the year** is still there under **Edit**, for when you would rather not list payments. It is for that one year, and wins over that year's payments only.

**From and To.** Under **Edit**, ongoing work and other income have **From** and **To**: they are listed in every year from the first to the last, and **To** is left empty while they continue. For one-off work both are optional, because its payments already put it in the right years. If you fill them in, it is also listed in each year the dates cover, and a year with nothing recorded says so, for example "Runs Nov 2025 to Mar 2026 · no amount for 2025 yet", with **Add**, and is counted as [Income with no amount](#check-your-year). **To** cannot be before **From**. Changing the dates never removes anything: a year that has an amount and is now outside them stays listed, marked **Outside its dates**, and still counts. Clear **From** on one-off work to go back to its payments alone.

### Side work paid by bank transfer

Bank transfers are added by hand. Relio [does not collect them from your mailbox](#money-received-from-a-bank), because most money received is not income. When one is, add the bank's notice yourself: its PDF or a screenshot, under **Add**, in **Chat** or from your phone. If you only want the amount counted, press **Add a payment** on the side work's card instead and type it.

From a notice, your own server reads **who paid, how much, the day it was credited and the reference**. Of the account the money reached, only the **last 4 digits** are kept and shown ("•••• 3344"), in Relio's fields and in the text it stores. The bank's own file is kept as it arrived, so opening it shows what the bank printed.

A notice you add shows on **Income** under **Money received**, and Home says how many transfers there are to sort. If you already have income, press **Money received** to open the list. Nothing is income until you say so.

![Money received on the Income page, one payer open](images/income-transfers.png)

Transfers are grouped by payer, and you are asked **once for each payer**: "What is the money from Contoso Digital Sdn Bhd?"

- **Income from side work.** Freelance or part-time work. Choose the side work it belongs to, or **New side work**, which is named after the payer (you can change the name) and asks how you are paid for it, as for any [side work](#side-gigs-and-freelance-work). Each transfer becomes a payment dated the day it was credited.
- **Pay from a job.** Your salary reaching the bank. The notice is kept with the job as proof and **adds nothing**: that pay is already counted from your monthly pay, payslips or EA form, so the same money is never counted twice.
- **Not income.** A refund, a gift, a loan, or your own money moved between accounts. It stays in Records and is not counted.

Untick any transfer that is different, then press the one button: **Add 6 transfers as income · RM 2,784**, **Keep 6 transfers as proof of pay** or **Mark 6 transfers as not income**. The message that follows has **Undo**, which puts them back to waiting and removes a side work it had just added.

- **Your answer is remembered for that payer.** Their later transfers arrive as "Suggested · same payer as before" and come first on the list. They still wait for your press, and **Change** asks again. Nothing is ever added by itself.
- **One transfer that is different.** Press a transfer to open it. You can see its date, reference and the last 4 digits of the account, open its document, and give that one transfer its own answer, or press **Ask me again** to put it back to waiting. What you said about the payer stays for the rest. Sorted transfers are under **Money received, sorted**.
- **A payer that could not be read** is asked about each time. Open the transfer's document in Records and type who paid under **From**. A transfer whose **amount or date was not read**, such as one in another currency, cannot be added as income until you type them there.
- **The same notice twice**, such as an email and its reminder, is marked as a [possible duplicate](#possible-duplicates) and counted once.
- **The date decides the year**: a transfer credited on 1 January counts in the new year.
- If you change a kept notice's amount or date in Records, its payment follows. Moving the document to the bin removes its payment.

On the income's card, the payments are listed **by month** under **From bank transfers**. Press a month to see its transfers, and press one to open its document. The year's amount is their sum, unless you typed a total: then the card says "6 transfers add up to RM 2,784; you entered RM 3,000" and your total is used until you press **Use the transfers**, which you can undo.

Relio reads single notices of money received. **A full bank statement is not imported**: it is kept as a document, and its lines are not turned into transfers.

### Other income

Choose **Other income** for rent, royalties, taxable interest or something else. Enter payments and costs, or one total, as for side work. Some kinds show "The estimate does not cover this" and cannot be added. See [What the estimate leaves out](#what-the-estimate-leaves-out).

### Tax to keep aside

Your employer takes tax from your pay each month. Nothing is taken from side work, rent or other income. If that income adds to your tax, the Income page says **Keep about** how much **aside for tax**, and when it is due. The figure is the difference between your tax with this income and without it, and it changes with each payment you add. It uses the higher end of the estimate. It is not shown while a job or other income has no amount yet, or after you file.

### Instalments paid to LHDN (CP500)

If you have income that is not from a job, LHDN may send you a CP500 notice asking you to pay tax in instalments during the year. On the Income page, press **Instalments paid to LHDN** and enter the total you have paid for that year so far. The last one can fall in January of the next year. Leave it empty if you never got a notice.

Relio takes them off the tax to keep aside, the estimate on Home and what is left to pay after you file. You can also add or correct them after filing. The total is listed under **Figures to file**.

### Monthly tax deductions (PCB)

Your employer takes some tax from each month's pay. There are two ways to give Relio the total for the year:

- **From your payslips.** Once AI has read a payslip for every month of the job, and each of them shows the tax, press [**Use these totals**](#use-the-payslip-totals) on the job's card. Nothing is typed.
- **By hand.** Press **Edit** on the job's card and enter the total for the whole year, added up from your payslips. Enter 0 if none was taken.

Once every job has this figure, Home shows whether to expect a refund.

### Which payslips you have

Once [AI has read](#let-ai-read-a-receipt) at least one payslip for a job, its card on the Income page shows twelve boxes from January to December, in two rows on a phone.

| Box | Meaning |
|---|---|
| Filled, with a tick | A payslip for that month is kept and read. Press it to open the payslip in Records. **View job** takes you back to the employer |
| Outlined, with a warning sign | Two payslips for that month [disagree](#two-payslips-for-one-month), so the month is not counted yet |
| Dashed outline | A payslip is expected and none has been read |
| Faint | None is expected: before you started, after you left, or this month and later, since a payslip comes at the end of its month |

The count beside **Payslips** shows how many expected months have been read. Look under the months for totals for tax (PCB), EPF and SOCSO and any gaps such as "Missing: May, September". With a mailbox connected, **Look in my email** beside it searches your mailboxes for those months' payslips and lets you keep them from there: see [When something was missed](#when-something-was-missed). If a payslip you have is listed as missing, it has not been read yet: use [Read N payslips](#find-a-document) in Records. A figure is added up only when every payslip counted shows it. If one month's payslip lacks it, the figure is not in the line, and the card says which, such as "Tax is missing on December's payslip, so it is left out" (see [Use the payslip totals](#use-the-payslip-totals)).

A payslip counts for the job you choose under **Proof for income you already entered** when you press **Use as proof**, and for that job only: giving it to another job moves it. One you [took off a job](#what-a-document-is-proof-for) is not counted for that job again. One you have not done that for counts for the job you had that month, as long as you had only one. With two jobs in the same month, Relio goes by the **employer's number** printed on the payslip (the employer's income tax number, which starts with E, or its EPF number): the payslip counts for the job whose other payslips carry the same number. A payslip with a number Relio has not seen before counts for the one job of that month it knows no number for, as long as every other job of that month is known by a different number. So a second job you start while still in the first needs no job chosen: the first job's number is known from the months you held it alone. If two jobs ran side by side from the start, use one payslip of each as proof, and the rest follow. A payslip with no number still needs its job chosen, and so does one with a new number when Relio knows a number for every job of that month, or for fewer than all but one. If the payslips placed with one job this way carry two different numbers, one of them is some other employer's, and Relio places none of them. A payslip you matched to a job yourself is never moved. If one number turns up on the payslips of two jobs, or one job's payslips carry two different numbers, Relio matches nothing by number for them and leaves it to you. EA forms are not counted here.

### Two payslips for one month

A month can have more than one payslip for the same job: a bonus paid on its own payslip, pay in two parts, or the same payslip kept twice. Relio tells them apart by their figures:

- **The same figures throughout** (pay, tax, EPF and SOCSO): one payslip kept twice. It is counted once. Records also marks the two as a [possible duplicate](#possible-duplicates).
- **Different pay, or a different amount paid out together with different tax, EPF or SOCSO**: two payslips. Both are part of that month's pay, so their figures are **added together**. The card says so, such as "December: 2 payslips added together", and the month's box opens the one read last.
- **The same pay with different figures**, such as one that shows tax and one that does not, or two with the same pay, tax, EPF and SOCSO and only a different amount paid out: this may be one payslip read twice, such as its PDF and a photo of it, and Relio cannot tell which reading is right. The month's box turns into a warning, the card says "December has two payslips that disagree. Open them to check.", and **that month is not counted** and the totals are not offered until you settle it:
  - If one is a copy, open it with **Open payslip 1** or **Open payslip 2** and move it to the bin, or press **Keep this one** on the duplicate notice.
  - If they really are two payslips, press **They are two payslips** on the card, or **They are different** on the duplicate notice. Both are then added.
  - With three or more payslips in the month, such as pay in three parts, the button is **They are separate payslips**. One press settles all of them. An exact copy among them is still counted once.
  - After either, the card keeps a line under the months with **Undo**. It stays for as long as that holds, because it changes the tax counted.

What you say about two documents in Records holds here too: two payslips you marked **They are different** are always added together, and the card shows a line with **Undo** for them as well.

**What Undo forgets.** Each line undoes exactly what it names, and nothing else:

- With two payslips in the month, the line is "March: counted as 2 separate payslips, because you said so." **Undo** forgets that, and the month is in doubt again.
- Right after you press **They are separate payslips** for three or more, the line is "March: counted as 3 separate payslips, because you said so." Its **Undo** takes back that one press: the pairs that press newly called separate. Two of those payslips that you had already marked **They are different** in Records stay different, and have a line of their own.
- Relio keeps what you said about each pair of payslips, not which press said it. So once you reload the page or come back later, there is one line for each pair, such as "March: payslips 1 and 3 are counted as separate, because you said so.", each with its own **Undo**. The numbers follow the order the payslips were read in, the last one first, and **Open payslip 1** and **Open payslip 3** beside the line open them. Undoing one pair puts the month in doubt again, and **They are separate payslips** is back to settle it in one press.
- A card shows the first three lines. Press **and N more** to see the rest.

Until you use them, these figures change nothing in your income, your tax paid or the estimate.

### Use the payslip totals

When a job has a read payslip for **every month** you worked there in the year, and no more are coming, its card offers **Use these totals** with the tax, EPF and SOCSO the payslips add up to. Press it and those three become the job's figures for the year: the tax counts as your [monthly tax deductions](#monthly-tax-deductions-pcb), and the EPF and SOCSO replace the amounts Relio was estimating from your pay. A message offers **Undo** for about 10 seconds, which puts back exactly what was there before, including nothing.

- **No more are coming** means the year is over, or you have left the job. While the year is still running the button is not offered, even with a payslip for every month so far, so that part of a year is never counted as the whole of it. The card says what it is waiting for.
- **While a month is missing** there is no button. The card names the months. Add those payslips, or read them with [Read N payslips](#find-a-document).
- **While two payslips for a month disagree** there is no button either. [Settle them first](#two-payslips-for-one-month).
- **Your pay is not touched.** Only tax, EPF and SOCSO are filled in. Your pay stays an estimate, and Relio still asks for [your EA form](#when-your-ea-form-arrives) after the year ends.
- **A figure no payslip shows is left as it is.** If none of the payslips has a SOCSO line, for example, only tax and EPF are filled in, and the card says so. If none shows tax, enter it by hand, 0 if none was taken.
- **A figure missing on some payslips is left out.** Tax, EPF and SOCSO are each offered only when **every** payslip counted shows that figure. If December's payslip shows no tax, for example because that line could not be read, the tax is not offered and whatever is entered for it stays untouched, while EPF and SOCSO are still offered. The card says "Tax is missing on December's payslip, so it is left out". Open that payslip from its box and press **Read the details for me** again, or enter the year's tax under **Edit**. Adding the other eleven months would pass part of the year off as all of it.
- **A printed zero is a figure.** A payslip that prints tax as 0.00, because that month's pay was under the threshold, counts as showing it. Only a figure that is not printed, or could not be read, is missing.
- **Matches your payslips** is shown instead of the button once the figures in use are what the payslips add up to.
- **Update from payslips** is offered when they differ, for example after a payslip is read again or after you typed a figure by hand. It shows each figure that would change, as old → new.
- **After the EA form is entered** its figures are the final ones. The payslips then only fill a box the form left empty, and the card says "The figures from your EA form are used, not these" when they differ.

You can always type the figures yourself under **Edit** instead.

### When your EA form arrives

Your employer gives you an EA form by the end of February. Until then, Relio works from your monthly pay and bonuses.

1. On the job's card, press **Enter EA form**. It appears once the year is over. Before that, press **Edit** and open **EA form figures**.
2. Copy in **Monthly tax deductions (PCB)**, **Total pay for the year**, **EPF you paid** and **SOCSO and EIS you paid**.
3. Press **Save**.

The EA total replaces the estimate for that job. It is not added on top. If you [used your payslip totals](#use-the-payslip-totals) earlier, check the tax, EPF and SOCSO boxes against the form and correct any that differ: the form is what LHDN has.

Relio keeps estimating EPF and SOCSO until you fill in those two boxes, and Home keeps asking for them. If the form shows none, enter 0.

### Correct or remove income

On the Income page, press any pay, bonus, payment or cost to change or remove it. Press **Edit** beside the job or project name to change its name, dates and yearly figures. For side work and other income the dates are [From and To](#side-gigs-and-freelance-work).

**Removing one line.** **Remove** asks first. The message afterwards says what was removed, with **Undo**, which puts the same line back.

**Removing a whole job or income.** Press **Edit** on its card, then **Remove this job** or **Remove this income** at the bottom of the form, away from **Save**. Relio asks first. The income then stops counting in every year, with its pay, bonuses, payments, costs and yearly figures. Its payslips and other documents stay in Records and are no longer shown as proof for it. While it can still be put back, the payslips attached to it are not counted for another job, and Relio does not offer them as a new job. You can put it back in two ways:

- **Undo** in the message shown for about 10 seconds.
- After that, at the bottom of the Income page, in whichever year you have open: a line such as "Removed · Contoso Sdn Bhd · kept until 26 Jan 2027" with **Undo**.

Putting it back restores exactly what was there: the same pay lines, bonuses, payments, costs, yearly figures and attached payslips, so every total is the same as before. Thirty days after you removed it, it is deleted for good and the line disappears. While it is removed, it cannot be changed, and a person who has only removed income counts as having no income records.

**Two things the form tells you before you save.**

- Adding monthly pay from a date that already has one replaces the earlier amount. The form says so first, such as "You already have RM 5,000 a month from 1 Jul 2026. Saving replaces it with this amount."
- Emptying a year's total, or the total income from the EA form, takes that figure away. The form says what was there and what is used instead, such as "Saving removes the total of RM 900 for 2025. Your payments and costs are used instead."

## Claim a relief

Start from a document with **Claim a relief with this**, or choose **Relief without a receipt yet** on **Add**.

1. Choose what it was for.
2. Enter the amount you paid. Enter the full amount, because Relio applies the limit.
3. If **Who was it for?** appears, choose an answer. If you choose **My child** and more than one child is listed, choose which child.
4. Read any note shown for that relief. It may list conditions Relio cannot check.
5. Press **Add claim**.

Relio uses the relief’s rules and [your details for that year](#add-your-spouse-and-children). It skips the question when there is only one answer. For example, if you were single and had no children, a dental bill is for **Me**. If your marital status is unanswered, **My spouse** is still possible. Choosing it leaves the claim waiting for your marital status.

The answers follow each year, so you do not have to remember anything when your household changes:

- **My spouse** appears for a year once its marital status is **Married**. A year before you married never offers it.
- A child appears for the year they were born and every year after, even if you add them later.
- A suggested claim has no answer saved while only one is possible. If you marry or add a child before you confirm it, it asks.

See [When you marry or have a child](#when-you-marry-or-have-a-child) for claims you have already confirmed.

If there is no possible answer, the claim says what to check. For a child-only relief, follow **Add your child in Settings**. A suggested claim like this cannot be ticked or confirmed, and Home does not wait for it before showing your next step. Press the claim to change its relief or remove it. If a saved answer no longer fits, Relio keeps it and marks the claim **Not counted**. Open the claim to correct it, or check **Your details** on the Year page. If only one replacement fits, the form shows it before you save.

Bills from the same issuer every month can be claimed in one press on Records. See [Bills you claim the same way](#bills-you-claim-the-same-way).

A claim you add counts straight away. A suggested claim counts only after you confirm it. See [Confirm suggested claims](#confirm-suggested-claims).

To change or remove a claim, open it on the Year page or under **Tax relief** on its receipt for that year. Removing a claim keeps its documents.

### Confirm suggested claims

A claim suggested by [AI reading](#let-ai-read-a-receipt) or [Chat](#chat) counts for nothing until you confirm it. Suggested claims are listed on Home, on the Year page, on their document in Records and in the chat that suggested them, under a heading such as **4 suggestions · not counted yet**. Relio never confirms one for you.

1. On Home, Year and in Records, check **Looks right** and **Check these**. Each claim says why it is there. Chat keeps claims with the reply that suggested them.
2. Tick or untick any claim. The box beside a group's name ticks or unticks the whole group.
3. Press **Confirm N**. N is the number ticked. Only the ticked claims are confirmed. On Home and Year, the button stays at the bottom of the screen when the list has more than five lines.

With one suggestion there are no tick boxes, only **Confirm**.

**Repeat bills.** A line such as **7 × RM 14.84** shows the total **RM 103.88**. Tick it to select all seven, or press the line to see each bill’s date, tick box and document icon. A dash in the box means some are ticked. **Confirm N** counts individual claims, even when the line is closed.

![Eight suggestions with seven matching bills grouped together](images/suggestions.png)

Bills group when the issuer, relief, amount, reason, year and person the claim is for match. Different amounts, missing issuers and blocked claims stay separate. Bills that ask **Who was it for?** group too, and one answer goes to all of them. A bill without a date says **No date**. Press an individual claim to edit it, or use **Edit** in Chat.

| Group | Ticked to begin with | What is in it |
|---|---|---|
| **Looks right** | Yes | You have already confirmed a claim from the same issuer under the same relief, and this amount is no lower than the lowest and no higher than the highest of those amounts. It says "Same issuer, same amount" or "Same issuer, usual amount" |
| **Check these** | No | Everything else, each with the reason |

Relio sorts by your own records only: your confirmed claims of that year and of earlier years. No AI is asked. A suggested claim is not a pattern until you confirm it, and a receipt in the bin does not count.

**Who it was for.** When every claim you confirmed from that issuer under that relief was for the same person, a new one is taken to be for that person too, so you are not asked again. The row names them, unless it is you. This is saved only when you confirm. To change it, press the claim's text and choose someone else.

Relio goes only by claims you answered when everyone possible now was already possible. "Me" from a year when you were single with no children says nothing about your spouse or child. So the first bill from each issuer after you marry or add a child asks **Who was it for?** once. The next ones follow that answer, including which child when the relief is only for a child. This also applies in the same year, when you change your marital status or add a child after confirming claims.

| Reason | What it means | What to do |
|---|---|---|
| **New issuer** | You have confirmed nothing from this issuer | Check the claim, then tick it |
| **New relief for this issuer** | You have confirmed claims from this issuer, but under another relief | Check the relief, then tick it |
| **Amount differs from usual** | The amount is lower or higher than every amount you confirmed for this issuer and relief | Check the amount, then tick it |
| **Issuer unknown** | Its document does not say who it is from | Open the document and fill in **From**, or tick it |
| **No document** | No receipt is attached | Press the camera button to add one, or tick it and [add the receipt later](#add-the-receipt-later) |
| **Who was it for?** | The relief asks who it was for, more than one answer is possible, and your earlier claims from that issuer do not settle it. That includes the first bill after you marry or add a child | Choose an answer in the row. The claim is then ticked. It cannot be ticked before |
| **Nobody it could be for** | The relief is for a spouse or child you do not have that year | Follow the link in the row. It cannot be ticked |
| **Possible duplicate** | Its document [may be kept twice](#possible-duplicates) | Press **Check it** and say which copy to keep. It cannot be ticked |
| **Relief switched off** | You [switched this relief off](#change-a-rule) | Confirming it changes no tax |
| **Would not count** | A condition of the relief is not met. The row says which | Open the claim to correct it, or remove it |
| **No such relief this year** | The relief does not exist in that year | Open the claim and choose another relief, or remove it |
| **Relief at its limit** | The relief is already full, so confirming changes no tax | Nothing. The claim stays in its group, because confirming it keeps the record and does no harm |

**To check a claim**, press its text to open it. You can change the relief, the amount, who it was for or the note, and press **Confirm** there, or **Remove claim**. The document button at the end of the row opens its document. In Chat, use **Document**, **Edit** and **Remove**.

**After the press.** A message says how many were confirmed, with **Undo**. Undo puts exactly those claims back to suggested, as they were. If you changed or removed one of them in the meantime, it stays as it is and the message says so, such as "5 back to suggested. 1 was changed since, so it stays confirmed."

**If some could not be confirmed.** The rest are still confirmed. This happens when something changed after the list was shown, for example in another window. The list then says "Confirmed 6. 2 need you:" and shows those two first, each with what to do: an answer to choose, or **Check it**. A claim that was removed in the meantime is counted in the message.

### Add the receipt later

A claim with no document says "Still needs: official receipt" on the Year page, or names the other document it needs. Press the claim to open it. You can then:

- Press **Add the receipt** and take a photo or choose a file. It is attached to the claim, and you are back on the Year page. If [AI reading](#let-ai-read-a-receipt) also suggests a claim from it, Relio opens the document in Records and says so. Remove the suggested claim if it is for the same spending.
- Press **Link** beside **Possible proof**, when Relio found a receipt in Records for the same amount. A receipt that is certainly the claim's is [linked by itself](#documents-linked-by-themselves).
- Choose a document under **Or use one already in Records** and press **Attach**. Documents used for nothing come first. Payslips, tax documents and damaged files are not listed.

A claim marked **Not counted** says why: it names the condition that is not met, such as the child's age, or says that the relief does not exist that year, that you switched it off, or that a question still needs an answer. Relio asks for its receipt only if it could count.

### Conditions to check yourself

- **Parents' medical care.** Your parents must be resident in Malaysia and treated in Malaysia. Relio does not ask about this.
- **Donations.** Approved donations are limited to 10% of your aggregate income. Relio applies this limit. On a joint return, each spouse's donations are limited by their own income.
- **Departure levy for umrah or a pilgrimage.** The rebate is the levy you paid: RM8 or RM20 in economy class, RM50 or RM150 in other classes. Each person can claim it for two trips in their lifetime, even if you file together. Relio uses the amount you enter and does not check it against these rates, so copy it from your ticket. It asks about earlier trips to apply the two-trip limit. Trips in later years never affect an earlier year.
- **Reliefs with a limit over several years**, such as breastfeeding equipment or a home camera. Relio asks which earlier years you claimed, unless your records already show that the limit is used up. A claim that was not counted does not use it up.

## Read the estimate

Home shows either one figure or a range.

- The **higher** figure counts only what you have entered and confirmed.
- The **lower** figure also counts the EPF and SOCSO relief expected from your pay, and any suggested claims.

The range closes when you enter the EPF and SOCSO figures from your EA form and confirm or remove suggested claims.

"Some income has no amount yet, so this will go up" means a job or side income is missing its amount.

The figure at the top of Home is the most useful one known: the likely refund or amount left to pay once every job has its PCB, and the estimated tax until then. The estimated tax and what was paid through PCB are under it. If you have side income with no tax taken from it, a line says about how much to keep aside.

Once every job has its PCB, Home shows about how much you may get back or still have to pay. If the estimate is a range, this is a range too, and it can run from a refund to an amount to pay. Until then, Home says how to get the missing figure:

| Home says | When | What to do |
|---|---|---|
| **Add the PCB taken by** your employer | The year is over or you left the job, and no payslip of that job has been read, or none of them shows tax | Press it and type the year's total |
| "10 of 12 payslips from … read", then **Add May and September** | The year is over or you left the job, and months are missing | Add those payslips. If payslips are waiting to be read, the link is **Go to N unread payslips** and opens them in Records. **Or type the year's total yourself** is underneath |
| "All 12 payslips from … are read", then **Use their totals** | Every month is read | Press it, then [**Use these totals**](#use-the-payslip-totals) on the job's card |
| "December has two payslips that disagree", then **Open them to check** | Two payslips for one month may be one read twice | Press it and [settle them](#two-payslips-for-one-month) on the job's card |
| "Tax is missing on December's payslip", then **Add the PCB taken by** your employer | Every month is read, but one payslip shows no tax | Read that payslip again from the job's card, or press the link and type the year's total |
| "RM 2,832.50 tax taken from pay so far, from 11 payslips", or nothing | The year is still running | Nothing. The year's figure cannot be known yet, so Home works out no refund from part of a year |

The [summary on the Year page](#where-your-income-goes) shows these same figures, with how they come about.

For 2027, Relio uses the Budget 2027 rules. Parliament has passed them, but they are not law until the Finance Act 2026 is published. Until then the estimate says so, the figures may change, and you cannot mark 2027 as filed. Relio [checks every Monday](#keep-up-with-rule-changes) and treats the rules as law by itself once the Act is out. You do not need to confirm anything.

### When you marry or have a child

[Add your spouse](#your-spouse) in Settings with the year you married, or set your marital status in **Your details** on the Year page. [Add your child](#your-children) in Settings. From then on, claims for those years can be for them. Earlier years do not change.

Claims you already confirmed for that year stay as they are. If some were saved as **Me** when nobody else was possible, the Year page says so once above **Claims**, such as "3 claims could be for your spouse".

- **Check** lists only those claims. Open one, choose who it was for and press **Save**. **Show all** brings back the full list.
- **Dismiss** leaves them as they are. The line does not come back for those claims. A message offers **Undo** for about 15 seconds.

The line is not shown on Home, and not for a year you have filed. A second child does not bring it back.

If you divorce, or a child is no longer in your household, a claim for them is kept and marked **Not counted** with the reason. The next bill from an issuer whose bills were for them asks **Who was it for?** once, if more than one answer is still possible and none of your other bills from that issuer settles it.

## Use the Year page

![The Year page](images/year.png)

The Year page starts with a summary. Just below it, open **Your details** to check the assumptions for this year or **Figures to file** to get the amounts for MyTax once you have income. **Technical details** shows when the rules were checked.

- **See where your income goes**, at the top. See [below](#where-your-income-goes).
- **Get the figures to file.** See [File your tax](#file-your-tax).
- **See your reliefs.** Press **Reliefs** to expand the list when five or more are in use. Each one shows how much you have used and its limit, with any [limits inside](#limits-inside-a-relief) it. You can also see reliefs you have not used and those that are not for you this year.
- **Check your claims**, find one, and change or remove it. See [Claims](#claims) below.
- **Check your income.** Press one to open it on the Income page.
- **Change your details for the year**, such as marital status. A change applies to that year only.
- **Compare your tax with other years** at the bottom, once two years have income. See [Your tax by year](#your-tax-by-year).

At the start of a new year, Relio carries over the details of the latest earlier year. The estimate counts them, and **Your details** says "Carried from 2026, not checked yet." Home asks if everything is the same as that year. Press **Yes, the same**, or **Check them** to change something. On the Year page, **All the same** does the same as **Yes, the same**.

Details are never carried backward. What you answer for 2026 changes nothing in 2025: marrying, having a child, a disability or buying a home says nothing about the year before. An earlier year you have not filled in starts unanswered, and Relio asks. Until you answer, it gives no relief that depends on the answer.

There is one exception. **Single** means never married, so if you were single in 2026 you were single in every year before it. An earlier year with no marital status of its own shows **Single** with "Follows from 2026", and Relio does not ask. It goes by the nearest later year that has a marital status. If that year says married, divorced or widowed, the earlier year stays unanswered. If you later change 2026 from single to married, the earlier years become unanswered, not married. Only the marital status follows. Your other details for the earlier year are still asked.

| Your details say | Meaning |
|---|---|
| **Married**, "Married since 2026" | Nobody answered for this year. It follows from [the year you married](#your-spouse) |
| **Single**, "Married since 2026" | The same, for a year before you married. Press the row if you were married, divorced or widowed then |
| **Single**, "Follows from 2026" | Nobody answered for this year. You were single in 2026, so you were single before it. Press the row if that is wrong |
| "You married in 2026. Check this year." | This year's own answer does not fit that year, for example **Married** in 2025. Relio leaves it as it is. Press the row to correct it |
| **Add the year you married** | You have a spouse in Relio without that year. Press it to enter the year. Saving brings you back to these details |

**If you divorce or are widowed**, press **Marital status** in the details of that year and choose it. That year and the years after follow it. The years before stay married. A year since you married cannot be **Single**. If you choose it, Relio says so before you save: choose **Divorced** or **Widowed**, or press **change the year you married** to correct the year.

A year you marked as filed keeps the details it was filed with, whatever you change later.

### Where your income goes

The Year page opens with one sentence, such as "Of RM 114,000 income, RM 24,830 is covered by reliefs and RM 89,170 is taxed. Estimated tax: RM 7,342." Under it, a bar shows the same split, and the lines below the bar give each part with its amount:

| Part | Meaning |
|---|---|
| **Covered by reliefs** | Income your reliefs keep from being taxed |
| **Taxed** | Your chargeable income, which the tax is worked out on |
| **Business loss**, **Donations** | Shown only when you have them. They come off your income before any relief |

The tax is the same figure or range as on Home. When it is a range, the split is that of the lower figure, and a line says what the lower figure counts. "No tax to pay" is shown when the tax comes to nothing, for example when reliefs cover all your income or a rebate takes the rest.

- **Still to use** lists up to three reliefs that could save you the most tax, with how much is left and what it is worth. Press one to add a claim for it. After the year ends the list is called **Not fully used**, for receipts from that year you may have missed. It is not shown once the year is filed.
- **How the tax is worked out** is closed until you press it. It lists each band your taxed income reaches, such as "Next RM 19,170 at 19%", with the tax in that band, then any rebates, then the tax for the year.
- **Before you add income**, there is no bar. The page asks for your income with **Add income**.
- **Once the year is filed**, the sentence and the bar show the figures you filed, and stay that way if you change something afterwards. If your income is on your spouse's return, the page says the tax is there.

### Your tax by year

Once you have income recorded in two or more tax years, **Your tax by year** appears at the end of the Year page. It has one row for each year, oldest first, for up to the last five years with income. Each row gives the year, its tax and its reliefs in words, such as "2025  RM 4,310 tax filed, RM 21,400 reliefs", with a bar underneath. The bars are drawn against the year with the most tax, and a very small tax still gets a bar wide enough to see. The year you have open is the highlighted row.

| A row says | Meaning |
|---|---|
| **tax filed** | The year is marked as filed. The tax and reliefs are the ones you filed, and stay that way if you change something afterwards |
| **estimated tax** | The year is not filed. It is the same figure as the summary at the top of that year: the lower one when the estimate is a range |
| **No tax** | The tax for that year comes to nothing |
| **Not worked out yet** | The year has income without an amount, or Relio has no rules for it. Open the year to see what is missing |
| **Filed on your spouse's return** | You filed together on your spouse's return, where the tax is |

Press a row to open that year. It does the same as choosing the year at the top of the page.

### Claims

![Claims under their reliefs, with the limits inside Medical expenses](images/claims.png)

**Claims** lists what you have confirmed for the year, under the relief each claim is for. The line beside the heading adds them up, such as "47 claims · RM 17,020.38 claimed · RM 15,716.48 counts". What counts is what your estimate uses after every limit.

**One heading for each relief.** It shows the name, the number of claims, and what you claimed against the limit, such as **Lifestyle · 12** and "RM 2,853.90 / RM 2,500", with a bar. Under the bar it says what is left out: "RM 353.90 over the limit does not count", or "RM 600 not counted" when a claim does not count at all. The relief that counts for the most comes first. With four or more reliefs, only the first is open. Press a heading to open or close it, or **Expand all**.

**Inside a relief**, each line names the issuer, with the date on the receipt under it and who it was for when that is not you. The amount is on the right, then the way to its document.

| You see | Meaning |
|---|---|
| "20 × RM 14.84" under an issuer | Equal bills from one issuer, folded into one line with their total. Press it to see each bill with its date |
| "3 bills" under an issuer | Three or more bills from one issuer at different prices, with their total. Press it to see each one |
| The page icon | Opens the receipt in Records |
| The camera icon and "Still needs: official receipt." | The claim has no document. Press the camera to [add one](#add-the-receipt-later) |
| "No date" | The receipt has no date on it |
| "Not counted." and a reason | The claim adds nothing to your reliefs. Press it to correct it |
| "Possible duplicate. Open its document to check." | Its receipt looks like another one you keep. Press the page icon and [say which to keep](#possible-duplicates) |

Press a claim to change its amount, relief or who it was for, to attach a document, or to remove it. Removing a claim keeps its documents.

**Find a claim.** With eight or more claims, a search box is above the list. Type an issuer, a relief or an amount: "25" finds every RM 25 bill. Beside it you can choose the order: **Largest first**, **Newest first** or **Issuer A to Z**. When your claims are for more than one person, **For everyone** narrows the list to one of them.

**See what is wrong.** Under the search box, **Needs a look** lists claims that are not counted or may be duplicates, **Not counted** only the first kind, and **No document** claims with no receipt. Each shows how many there are, and one with none is not shown. **All** brings the whole list back.

While you search or filter, every relief with a match is open, its heading counts the matches, such as "2 of 12", and the line at the top says how many claims are listed and what they add up to. The limit and the amounts in a heading are always those of the whole relief. If nothing matches, press **Clear filters**. Your search and filters stay in the page address, so going back from a document returns you to the same list.

After you marry or add a child, one line above the list says how many claims [could be for them](#when-you-marry-or-have-a-child).

A year with no claims says so, with **Add a claim**.

### Limits inside a relief

Some reliefs have parts with a lower limit of their own. Medical expenses has one limit for everything, and inside it dental treatment, check-ups and vaccination each have a smaller one. EPF and life insurance share one limit, and each has its own inside it. Relio takes these limits from the [tax rules](#see-and-change-the-tax-rules) of the year, and counts a part only up to the lowest limit that applies to it.

Wherever a relief is shown, such a part has its own line:

- **Under Claims**, the relief's heading keeps the overall figures. Each part you claimed has its own line under it with its limit, a bar, and "RM 612 left", "Used in full" or "RM 350 over the limit does not count". Claims under the relief itself are under **Everything else**. The last line names the parts you have not used, such as "1 more limit inside: Vaccination, up to RM 1,000".
- **Under Reliefs** on Home and on this page, the relief says "RM 8,612 left overall · limits inside". That room is not open to one part alone: each part shows what is left of its own limit. On Home, parts you have not used are behind **2 more limits inside**.
- **On the Tax rules page**, a part says "Restricted to RM 1,000".

What is left for a part is never more than what is left in the relief around it.

## Add your spouse and children

### Your spouse

1. Open **Settings → Tax return → People** and press **Add your spouse**.
2. Enter the year you married under **Married since**, as four digits. It cannot be a year that has not come yet. You are married from that year on and single before it, for both of you, in every year that has no answer of its own. No relief for a spouse is given in an earlier year.
3. Add their income, documents and claims in the same way as yours. Choose their name first.

Once your spouse has income or answers of their own, your details show those and say **From** their name **’s records**, in the years you were married. To change one, choose their name first.

To change the year you married, open **Settings → Tax return → People**, press your spouse's name and change **Married since**. If you added your spouse before Relio asked for it, enter it there. Until then, each year without an answer asks for your marital status.

Relio keeps one spouse and one year of marriage. If you marry again, set the marital status of the years of your first marriage yourself on the Year page.

The Year page then compares your two returns. It always says whether to file separately or together. It tells you if filing together would save tax and whose return to use, or if a claim or a child saves more on the other person's return. That includes a child you share half each and a child neither of you has claimed. You both see the same advice. Filing together is compared only if you both have income and lived together all year.

### Your children

1. Open **Settings → Tax return → People** and press **Add a child**.
2. On the Year page, open the child's details. Check whether they are studying, registered as disabled or married.
3. Set **Claimed by you** to all, half or none. Your spouse gets the rest automatically.

In the year a child turns 18, you still get the under-18 relief, or the relief for higher education if that applies. You never get both. From the next year, relief depends on whether they are studying. Relio asks about older children again each year.

## File your tax

**What's next** on Home names your form and the day it is due, all year, even if there is still something to add first. While side work has no answer on [how it is paid](#side-gigs-and-freelance-work), it says "Form BE or Form B", shows the date for Form BE with the later date for Form B beside it, and links to the entry. On Form B it says which entry is the reason. Once the year ends, **See the figures to file** is under it. If the date passes and you have not marked the year as filed, Home says it is overdue, and keeps a line under **To do** after it moves on to the new year. Relio does not send reminders, so press **Add to calendar** there once everything is in, or at any time under **Figures to file** on the Year page, to put the date in your own calendar with a reminder two weeks before.

1. Open the Year page and expand **Figures to file** just below the summary. The amounts you type come first, in the order MyTax asks for them.
2. Check them against your EA forms and documents.
3. File on [MyTax](https://mytax.hasil.gov.my). Press an amount in Relio to copy it as a plain number. It keeps a tick until you leave the page, so you can see where you were. Relio does not send anything to LHDN.
4. Compare the summary in MyTax with **MyTax should then show**. If they differ, check what you typed before you submit. If filing together saves tax, Relio shows the tax for both of you instead, because each person’s own totals are not what MyTax will show.
5. Press **Mark as filed** and enter the date. If you have a spouse in Relio, say whether you filed separately or together, and whose return you used.

Each side work marked as a business has its own group, and so does side work recorded as regular that has not been asked yet. Above the figures, Relio says which form they are for and why: "Form B because Deliveries is marked as a business", with **Change**, or "Form BE or Form B: it depends on whether Deliveries is a business", with **Answer**. If you recorded its payments and costs, they are added up as **Sales** and **Costs**. MyTax also asks for costs by type and for what the business owns and owes, which Relio does not track.

**Mark as filed** appears after the year has ended. It saves the figures as you sent them.

If that year's details were carried from an earlier year and you never checked them, **Mark as filed** asks "Details carried from 2026. Still right?" Choose **Yes, the same** to file. Choose **No, check them first** and press **Check your details** to open them. Nothing is filed until you come back. If you file together and your spouse's details were carried too, choose their name and check theirs first.

If you change something that affects that year's return afterwards, Relio tells you that your figures now differ. Changes to later years do not count. If you correct your return with LHDN, press **Mark as filed again**. Relio keeps every version.

Home then shows the tax left to pay and its date, or the refund to expect. Press **I paid it** or **I received it** once the money has moved. To take that back, open **Figures to file** for that year and press **Undo**. If you file the year again, Home shows only the difference. The amount needs the PCB figure from every job, and from both of you if you filed together. If one is missing, Home asks for it. You can add it after filing. If you paid [instalments](#instalments-paid-to-lhdn-cp500), add them too.

**Download everything** gives you a ZIP file with your original documents, a list of them, a summary PDF and `income.csv`, which lists your pay, bonuses, payments, costs and totals. Chats are not included. If you filed together, the summary shows the joint return as you filed it, with both incomes, whichever of you downloads it. Until you file, the summary also lists claims that are recorded but not counted, such as one you have not confirmed. Keep a copy somewhere safe.

## Keep documents for 7 years

Relio keeps documents until 31 December, 7 years after the year you file. If you file in 2027, that is 31 December 2034. A year you have not filed has no end date. If you file a correction later, the 7 years start again from that later year.

This is Relio's own setting, not a statement of the law. You may need to keep some documents for longer.

Nothing is deleted without asking you. When documents have been kept long enough, **Settings → Safety → Keeping documents** lists the years, with a **Download** button for each, and two choices:

- **Keep them another year.** Relio asks again next year.
- **Move to bin.** They are deleted for good after 30 days.

To keep a year for longer, press **Keep longer** beside it and choose a reason: a tax audit or appeal, property you still own, or another reason. The documents stay until you press **Stop holding**.

## Let AI read a receipt

This is optional and off until you add a service. It fills in the shop, date and total for you, which is most useful for photos. The same service answers in [Chat](#chat).

You can use Anthropic Claude, OpenAI, Google Gemini, DeepSeek, xAI Grok, OpenRouter, or another service that offers an OpenAI-compatible API. To turn it on:

1. Get an API key from the service. It charges you for what you use.
2. In **Settings → Documents**, press **AI reading** to choose a service.
3. Pick the service and enter the key. For **Another service**, also enter its web address, which must be public and start with `https://`.
4. Choose a model from the list, or type its name, then press **Check and turn on**.

Relio first asks the model to read a made-up receipt. If it cannot, nothing is saved. Some models read text but not pictures. Relio says so, and those models work only for PDFs with text you can select.

To use it, open a document in **Records** and press **Read the details for me**. Check what it fills in. If it recognises a relief, it adds a suggested claim. [Confirm it](#confirm-suggested-claims) to count it. A receipt for tax paid to LHDN is marked **Tax payment** and gets no claim, and so is anything else from LHDN that you have not marked yourself. An insurance statement is split by premium, so it can add several claims. Lines that do not count are listed with the reason and what to do, and a statement addressed to someone else asks once whether you pay for the policy. See [How insurance is split](#how-insurance-is-split). From a payslip or EA form, it also keeps the gross pay, the tax deducted (PCB), EPF, and SOCSO with EIS, in ringgit only. From a payslip it keeps the basic salary too, when one is printed, and from either the employer's income tax number (the E number) and EPF number as printed. The basic salary is how Relio tells [a pay rise from a bonus](#pay-and-bonuses-from-your-payslips), and the numbers are how it tells [one employer's payslips from another's](#which-payslips-you-have). A payslip read before these were kept is offered again under **Read N payslips**. They show whenever you open the document and on its row in [Records](#find-a-document). Reading it again replaces them. Nothing is added to your income or your tax paid from them until you say so: once every month of a job is read, its card on the Income page offers to [use the payslip totals](#use-the-payslip-totals). To read all your payslips in one go, use [Read N payslips](#find-a-document) in Records; the Income page then shows [which months you have](#which-payslips-you-have). To sort a pile of new documents in one go, use [Read N documents for me](#find-a-document). If only one answer fits [the claim](#claim-a-relief), Relio fills it in and you can confirm in one press. If there is a choice, it asks first. Open the claim to change or remove it. It does not replace details you typed yourself. If the date it reads is in another year, the document moves to [that year](#add-a-document) and Relio opens it there.

**What leaves your server.** Only the documents you ask it to read, one at a time (**Read N payslips** and **Read N documents for me** send each of those N files, one after another, only after you press the button), [emails that look like tax documents](#find-documents-in-your-email) if you connect a mailbox, what you use in [Chat](#what-chat-sends), and any text, PDF or LHDN change you ask it to [compare with the rules](#update-rules-from-a-text-or-pdf). They go only to the service in use. The service's own terms decide how long it keeps them and whether it trains on them, so read those first. With some Claude models, if the model declines to read a document, another Anthropic model may read it instead.

**More than one service.** You can save several, but only one is in use. Open **Settings → Documents → AI reading** and press a saved service to change its model, use it, or remove it with its key. To replace a key, remove the service and add it again. **Turn off** stops AI reading and Chat, and keeps your saved services.

## Chat

Say what happened in your own words, and Chat works out what to record. It needs an AI service, the same one that [reads receipts](#let-ai-read-a-receipt).

![Chat suggests claims for two insurance premiums](images/chat.png)

1. Open **Chat**. If you have a spouse in Relio or more than one year, choose the person and the year.
2. Press one of the suggestions to start, such as **Check my year** or **Pay less tax**, or type a message, such as "I was promoted in July, from RM5,500 to RM6,500 a month" or "I bought a laptop for RM3,500". Press Enter to send, or Shift and Enter for a new line.
3. To add photos or PDFs, press the paperclip, paste them into the box, or drag them from your computer and drop them anywhere on the Chat page. While you drag files over the page it says **Drop to add**. Each file shows under the box with an **x** to remove it. Dropping or pasting does not send anything: press **Send** when the message is ready. A file that is not a photo or PDF is left out and named under the box, and the others are still added. They are saved in **Records** when you send.
4. Check what it suggests. Nothing counts until you accept it.

A message can have up to 4,000 characters and 10 files. If a file cannot be added, nothing is sent and your message stays in the box.

**Claims.** With one claim, press **Confirm** to count it. With two or more, tick the ones that are right and press **Confirm N**, as in [Confirm suggested claims](#confirm-suggested-claims): claims that look right are ticked to begin with, and each says why. The pencil (**Edit**) corrects a claim first, the bin (**Remove**) removes it and the document icon opens its document. A claim whose document [may be kept twice](#possible-duplicates) cannot be ticked and has **Check it** to open that document. Relio asks [who a claim was for](#claim-a-relief) in the claim's row, only when there is a choice. A claim with no possible answer cannot be ticked and shows what to check. Read any line about something to check, because Relio cannot check it for you. One that several claims share is shown once, above them.

**What a claim is worth.** The card says how much tax confirming takes off, on the income recorded so far. "At least" means one of the claims still needs an answer. If a relief's limit leaves out part or all of a claim, the claim says how much would count. Relio works these figures out itself. They do not come from the AI service.

**Not counted** lists what gives no relief, and why.

**Income.** Each suggestion lists what would be recorded, such as a job and its monthly pay from each date. Press the plus to **Add** it or the × to **Dismiss** it. With two or more, **Add all** does them together. To correct income after adding it, see [Correct or remove income](#correct-or-remove-income).

**Email.** Paste an email link or ask it to look in your email. See [Email in Chat](#email-in-chat).

**If a suggestion is wrong.** Say what is wrong in a message, such as "the raise was in August". Chat takes back the suggestion and makes a new one. It can do this only while the suggestion is waiting.

**Try again.** If a reply fails, press **Try again**. Your message is answered again and is not sent twice. Anything already suggested stays.

**Stop.** Press the square button to stop a reply. What it has already suggested stays. If you close the page instead, the reply is still finished and saved, and what it suggested is added once. On other pages [a line](#long-tasks-keep-going-when-you-leave-the-page) says "Relio is replying in Chat", then "Relio replied in Chat" with **See**.

**Past chats.** **New chat** starts again. **Past chats** opens or deletes earlier ones. Deleting a chat keeps its documents, its claims and any income you added. Income suggestions you have not added go with it.

Chats are not part of **Download everything**. They are in the [server backup](../README.md#back-up).

### Email in Chat

Chat can bring in an email from a [connected mailbox](#find-documents-in-your-email), so you do not have to download the file and attach it.

**Paste an email link.** Open the email in your webmail, copy its address from the browser, and paste it into the message with a few words, such as "this is the missing May payslip, add it". Chat fetches that one email from your mailbox, keeps its files in **Records** and reads them. Pointing at one email is your decision to keep it, so there is nothing to tick. Nothing else in the mailbox is kept.

The reply has a card for the email:

- what it was read as, such as "Payslip for Kedai Contoh, May 2026", with the sender, the subject and the date
- **Open**, which opens the file in Records
- **Undo**, which puts the email back on your [email list](#go-through-what-was-found) and moves its files to the bin, the same as undoing **Keep** there
- **Say what it is**, for a bank's notice of money received. It is not income yet: it waits under [Money received](#money-received-from-a-bank) on the Income page
- **Enter the password**, when a file is locked. It opens the file in Records, where you [enter its password](#files-that-need-a-password)
- **Always pick up**, when Relio did not recognise the sender by itself, so that next month's email is found without you

After a payslip, Chat says which month is in now and which months of that job still have none, and offers to look for those.

An email that is already in Records is not added again. The card says **Already in Records**.

If the link brings nothing, the card says why in one line, as in [When something was missed](#when-something-was-missed), with **Connect a mailbox** or **Enter the password** when that is what solves it. Chat then offers to search for the email instead.

In your message the link shows as **Email link · Gmail**, or the name of your webmail. Hover over it to see the address, or press it to open the email.

**Ask it to look.** Say "find my September payslip", "look in my email for the dentist's receipt" or "the payslip is missing, get it". When a check of your year shows payslips missing, Chat offers to look for them. The reply lists what it found, with the likely ones ticked. Press a row to read the email first. Tick the ones you want and press **Keep N**. Chat keeps nothing from a search by itself, because a search is a guess. What you keep is read the same way as from the [email page](#when-something-was-missed), and [the line at the top of the page](#long-tasks-keep-going-when-you-leave-the-page) that says how it went has **Undo**.

### Check your year

Ask "Is anything wrong?", "Check my year", "Am I missing anything?", "Any duplicates?" or "Any missing payslips?", or press **Check my year** in a new chat. Chat also checks before it tells you a year is ready to file.

![What a check of a year found, in Chat](images/chat-checks.png)

Relio runs the checks itself, by fixed rules, on what is recorded. The AI service only chooses to run them and says what matters most. A check changes nothing.

The reply shows one list. Each row says what was found in one line, with the numbers, and opens the page where you solve it. **Fix first** changes your tax or is wrong. **Worth a look** may be fine. **Good to know** needs nothing unless it surprises you. When nothing is found, the reply says "Nothing to fix" for that year.

| It says | It means |
|---|---|
| Documents that may be kept twice | Two documents look like the same bill, such as the PDF from an email and a photo of the paper. See [Possible duplicates](#possible-duplicates) |
| Claims that may be entered twice | Two claims have the same relief, amount and date, or use copies of one document, or were typed twice with no document |
| Payslips that disagree | One month has two payslips that look like one read twice with different figures. See [Two payslips for one month](#two-payslips-for-one-month) |
| Payslips missing | A month inside the job has no payslip, though other months have. This month is not missing yet. With a mailbox connected, the row opens [a search of your email](#when-something-was-missed) for those months |
| Job with no payslips | A job with no payslip at all and no EA form |
| Payslip figures missing | PCB, EPF or SOCSO is on some payslips of a job and not on others |
| Payslips differ from recorded pay | A full year of payslips adds up to more than RM 1 away from the EA form's PCB, EPF or SOCSO, or more than 2% away from its pay. Before the EA form, the payslips show pay or bonuses that are not recorded |
| Suggested claims not confirmed | Claims are waiting, so they do not count yet |
| Claims that need who they were for | A claim cannot count until you say who it was for |
| Confirmed claims that count for nothing | A confirmed claim does not meet its relief's conditions, or its relief is switched off |
| Insurance claims that cannot count | A confirmed claim from a premium statement cannot count, for example an education premium with no child, or a policy you said someone else pays for. The row opens the document, where **Remove this claim** takes it out. See [When the statement prints a coverage type](#when-the-statement-prints-a-coverage-type) |
| Insurance statements to read again | A premium statement with claims was read before Relio kept its lines. Open it and press **Read the details for me** |
| Claims over a relief's limit | More is claimed than the limit lets count. When the limit is one [inside a relief](#limits-inside-a-relief), it names the part, such as "Dental check-up and treatment: RM 1,350 claimed against a limit of RM 1,000 inside Medical expenses". Nothing needs doing |
| Unclaimed bills with room left | Bills from an issuer you always claim one way are waiting, and that relief has room. For a part with its own limit, the room is that part's |
| Receipts with no claim | Receipts kept with no claim |
| Claims with no document | A confirmed claim has no receipt attached. LHDN can ask for it |
| Claims from before your family changed | Claims answered "Me" before you had a spouse or a child. See [When you marry or have a child](#when-you-marry-or-have-a-child) |
| A relief your spouse should claim | A relief either of you can claim saves more tax on the other's return |
| Repeat bill with a month missing | An issuer billed you in four months or more, and one or two months in between have no bill |
| Money received not sorted | Notices of money received are waiting for you to say whether they are income. See [Side work paid by bank transfer](#side-work-paid-by-bank-transfer) |
| Income with no amount | A job or side income has no amount for the year |
| Payslips that belong to no job | Payslips have been read for an employer you have no job for, so none of their pay counts. See [Add your income](#add-your-income) |
| Side work: how it is paid not answered | This decides whether it is a job, a business on Form B, or other income on Form BE |
| EA form not entered | The year is over and a job still uses an estimate |
| No income after a job ended | A job ended more than a month ago and nothing is recorded after it |
| Side income with nothing to show | Side or other income is one typed total, with no payments or documents |
| Two jobs at the same time | Two jobs overlap by more than a month. This is fine if you held both |
| Questions not answered | An answer Relio needs for a relief is missing |
| Details copied from an earlier year | Your details were carried over and not checked |
| Return not marked as filed | The filing date has passed. It also says so for last year |
| Records changed after filing | The records no longer match what you filed |
| Files that no longer open | A file is damaged |
| Documents not read or sorted | Documents still to sort, or pay documents whose figures were never read, such as a locked PDF |
| Email cannot be read, Email not checked lately | Relio cannot sign in to a mailbox, or has not checked it for 3 days |
| The last backup failed, Backups have stopped | See [the server backup](../README.md#back-up) |

### Pay less tax

Ask "How can I pay less tax?", "What should I buy before year end?" or "Joint or separate?", or press **Pay less tax** in a new chat.

![Ways to pay less tax, in Chat](images/chat-savings.png)

Relio works out every saving itself: it works your year out again with one thing changed, and shows the difference in tax. The AI service only explains the list. Nothing is claimed or changed. Each row says what to do, what it needs and by when, with the tax it saves on the right, and opens the page where you do it.

| Idea | What it is |
|---|---|
| Confirm your suggested claims | What the claims still waiting would take off |
| Claim bills already in Records | Waiting bills from an issuer you always claim one way, where the relief has room |
| Everyday spending, such as **Gym or sports** or **Dentist** | A relief with room left. Shown only while the year is still running, with 31 December as the last day. For a part with [its own limit](#limits-inside-a-relief), such as dental inside medical expenses, it never asks for more than that part has left |
| The same, for a year that is over | Only as a document you may already have. Relio never suggests spending more for a year that has ended |
| **Private retirement scheme**, **Extra EPF**, **SSPN education savings** | Money you can still put away this year, and what locks it |
| File one joint return | Both ways are worked out. Shown when one return is lower than two |
| Change who claims a child | The split between the two of you that gives the lowest tax together |
| Let your spouse claim a relief | A relief either of you can claim that saves more on the other return. Only the one who paid can claim it |
| Move what is over a limit | The part over your limit would count on your spouse's return, if your spouse paid it |

Ideas worth less than RM 10 are left out. At most eight are shown, and ideas that cost nothing are never left out. The savings usually overlap, because each one takes the same top slice of your income, so the line under the list gives what all of them save together instead of a sum. Spend or put money away only if you meant to anyway: a relief gives back part of what you pay, never all of it.

A filed year gets no ideas. If something was left out, amend the return on MyTax.

### SSPN education savings

The relief is for the net amount: what you put in during the year, minus what you took out in the same year. For 2025 to 2027, money you took out to pay for a child's studies at diploma level or above is not subtracted (LHDN Public Ruling 5/2026, paragraph 6.9.3). LHDN's own example: RM 8,500 put in, RM 3,000 taken out for university registration and RM 2,000 taken out for something else gives RM 6,500, not RM 3,500.

Relio takes one amount and does not work the net out for you. Enter the net amount yourself, leaving out withdrawals that paid for those studies. The claim form says the same when you choose **SSPN education savings**. For 2023 and 2024 every withdrawal is subtracted.

### How insurance is split

One policy can hold premiums for different reliefs. Relio files each premium on its own, whether you type it in Chat or it reads the statement.

| Premium | Relief | How much | Who is insured |
|---|---|---|---|
| Life cover, family takaful, or the basic plan of an investment-linked policy | Life insurance | All | You or your spouse. A child from 2026 |
| Medical card, on its own or as a rider | Education and medical insurance | All | You, your spouse or a child |
| Critical illness rider with its own premium | Education and medical insurance | All | You, your spouse or a child |
| Critical illness sold at one price with term life or accident cover | Education and medical insurance | 60% | You, your spouse or a child |
| Education policy | Education and medical insurance | All | Your child must be the beneficiary, so you need [a child in Relio](#your-children) |
| Deferred annuity | PRS and annuity | All | You or your spouse |
| Waiver of premium rider, travel cover | None | | |
| Accident cover alone, or anything else | Not filed | | |

If you have only one total for life and medical together, Relio does not guess. Ask your insurer for the split, usually shown on the yearly premium statement. If it is not clear who is insured, Relio asks.

#### When the statement prints a coverage type

Many insurers print a coverage type beside each premium, such as LIFE, MEDICAL or EDUCATION. The AI service only copies what is printed: the policy number, the coverage type and the amount. Relio's own table then decides the relief, so the same words always give the same answer.

| Printed coverage type | Relief | How much |
|---|---|---|
| Life, Disability | Life insurance | All |
| Life/Education | Life insurance. Education and medical insurance if you say your child is the beneficiary | All |
| Education | Education and medical insurance, only with a child in Relio | All |
| Medical | Education and medical insurance | All |
| Critical Illness | Your choice: 60% under Education and medical insurance, or all of it under Life insurance | 60% or all |
| Critical Illness Type 2 | Education and medical insurance | All |
| Anything else, or nothing readable | Nothing is suggested until you say what it covers | |

A statement with no coverage types is split as in the first table.

Under the suggested claims, in Chat, in the document in **Records** and on the **Year** page under **Insurance statements**, Relio lists what the statement holds beyond its claims. These lines are never counted and cannot be ticked.

- **Does not count: Needs your child as the beneficiary.** An education premium with no child that year. Press **Add your child**. Once the child is added, the premium becomes a suggested claim. Relio never moves it to another relief by guess.
- **Does not count: Say what this covers.** The type is missing or not one Relio knows. Choose what it covers from the list on that line. You can change your choice later in the same place.
- **Critical illness.** Relio picks the way that counts for more with the limits you have used so far, and says which and why. Choose the other under **Count it as** if your insurer's notes say otherwise.
- **Confirmed, but cannot count.** A claim you confirmed earlier that the rules say cannot count, with the reason. Relio never changes or removes a confirmed claim itself. Press **Remove this claim** to take it out, and **Undo** to put it back.

When a statement is addressed to someone else, Relio asks once, at the document: "This statement is issued to someone else. Do you pay for this policy?" Small differences in how a name is written, such as the order of the words or "bin" and "binti", do not count as someone else.

- **Yes, I pay for it**: the premiums are suggested as usual. Relief is given for a policy you took out, so the name on the statement may be questioned.
- **No, someone else pays**: every line is listed as "Paid by someone else" and nothing is suggested.

Relio remembers the answer for that policy number, so the next statement for the same policy does not ask again. Press **Change** beside the answer to change it. The other person's name is not kept or shown.

Statements read before Relio kept these lines show on Home under **To do** as **Insurance statements to read again**. Open each one and press **Read the details for me**. Claims you already confirmed stay as they are. If one cannot count, Home lists it under **Insurance claims that cannot count**.

### What Chat sends

Your messages, the files you attach and the records it looks up go to the service in use. A link to an email is not sent: the service is given "[email link 1]" in its place, and Relio follows the link itself. Of an email Chat fetched, the service is told what it was read as, and its files are read by the service as any kept email's are. Of a search, it is told only how many emails were found, not their senders or subjects. Each reply uses up to the last 40 messages of that chat. Leave out anything you do not want the service to see.

## See and change the tax rules

![The Tax rules page](images/rules.png)

Press the gear, then **Tax rules**. Read across from the relief to **Limit or rate**. Tax rates, rebates and donations follow the reliefs. A relief listed under another shares that one's limit. When its own limit is lower, it says so, such as "Restricted to RM 1,000": see [Limits inside a relief](#limits-inside-a-relief). Pick a year at the top. Each year has its own rules, so a change counts for that year only.

Relio comes with rules for each year. You can change them when something is new, or wrong for you. Your changes are kept apart from Relio's rules, so you can always go back.

### Change a rule

1. Press the rule and change what you need. A relief has a name, a limit, what it covers, who it can be for, conditions and notes.
2. Press **Save**. Before anything is saved, Relio shows the old and new rule, how each person's estimate moves, and how many claims stop counting.
3. Press **Save** again to use it.

Every condition must be met. A few conditions say that one thing *or* another is enough. You can remove those, but not change them. Conditions about a child can be added only when the relief is for **My child** and nobody else. If a condition is not in the list, write it under **Notes** and check it yourself.

- **Switch off** stops a relief from counting, with everything inside it. Its claims stay in your records and the Year page says they are not counted. **Switch on** brings it back.
- **Use Relio's version** takes back all your changes to that rule.
- **Add a relief** makes a new one. It can stand alone or share the limit of an existing heading. You can **Remove** it once it has no claims.

If Relio later updates a rule you changed, yours stays in use and the page shows both. Press **Keep mine** or **Use Relio's**. If one of your changes stops working after an update, it is not used and the page says why. Press **Remove** to clear it.

If you have filed a year, its filed figures stay as filed, whatever you change.

### Update rules from a text or PDF

AI can read an announcement and suggest the changes. [AI reading](#let-ai-read-a-receipt) must be on. The text and that year's rules are sent to the service in use.

1. Press **Update from text**. Choose the tax year, then paste the text or choose a PDF. You must be able to select the PDF's text, so a scan does not work.
2. Press **Find changes**. It can take a few minutes. You can leave the page or close the tab: [Relio keeps going](#long-tasks-keep-going-when-you-leave-the-page), the line at the top says "Relio has read" with the name of the text when it is done, and the result waits under **Tax rules**.
3. Check each change against the words quoted from the text. Untick any you do not want. The page shows what the ticked ones do to your estimate.
4. Press **Use these changes**.

Two kinds of change are never ticked for you: one that switches a relief off, and one to a relief everyone gets without claiming, such as the relief for yourself. Each says so under it. Tick it yourself if you want it.

Relio saves exactly what you looked at. If a rule of that year changed after the page worked out the effect, for example in another tab, nothing is saved and the page says "These rules changed since you looked." Press **Review again** to see the changes and their effect as they are now, then press **Use these changes**.

Changes that could not be confirmed in the text are listed under **Not used**, with the reason. A new limit is used only when the quoted row or sentence is about that relief: it must name the relief and give the amount it has now, or hold its whole name and no other relief's. A figure the words give as the amount *before* a change, a bare year, and words about another relief are refused. AI can miss things, so read anything important yourself.

### Keep up with rule changes

Relio watches for news, but it never changes a rule by itself. The one thing it does alone is note that a year's rules have become law, which changes no figure. News is at the bottom of **Tax rules**, and Home says under **To do** when there is some.

**Ministry of Finance.** Every Monday, Relio looks at the Ministry's site for new pages about income tax. Press **Dismiss** once you have read one. The first check only notes what is already there.

**LHDN.** Every Monday, Relio also reads LHDN's table of reliefs and compares it with the week before. A new year, a changed amount, new wording, or an added or removed relief appears in the same list. With AI reading on, **Draft the change** turns one into changes for you to check. It reads only the rows that notice is about, as they were before and after on the day Relio saw them change. If LHDN changes the table again, the older notice loses **Draft the change**, and a draft already made from it opens as "These changes are out of date" and can no longer be used: press **Go to News** and draft from the newest notice. A notice from before Relio kept these rows cannot be drafted from: open the page and paste its text under **Update from text**. The first check only notes what is there. If Relio cannot read the table for a month, Home asks you to look yourself. Open **LHDN's table of reliefs**, then press **I've checked**.

**When a year's rules become law.** While a year's rules are passed but not yet law, Relio also reads LHDN's Budget page every Monday and looks for the Finance Act behind them. It treats the year as law only when the Act's own file is there and Relio can read in it the Act's name and number, the date of Royal Assent, a Gazette date that has come, and each amount the rules took from the Bill. From then on the estimate no longer says the rules are not law, **Mark as filed** appears once the year has ended, and News shows one line, such as "2027 rules became law on 31 Dec 2026 (Finance Act 2026, Act 890)", that opens the Act. No figure changes.

If the Act is listed but something is missing or different, the year stays as it was and News says once what Relio could not confirm, such as an amount it could not find. Dismiss it once you have read it. The check does not compare the tax rates, so read those yourself if the Act changed them. If Relio cannot read the page for a month, Home says the check has stopped working. Open **LHDN's Budget page** from News. If the Act is listed there, [updating Relio](../README.md#run-it-on-a-server) brings the confirmed rules.

**When Relio's own rules change,** Home lists what is different, once. Years you have not filed use the new rules. Filed years never change.

## Settings

![The Settings page](images/settings.png)

Settings has three groups: **Documents**, **Tax return** and **Safety**. Each row shows its current state. Press it to see the controls. A plus opens setup directly.

**Documents**

- **Email** shows the latest check or a problem. Press a mailbox to check it now, which [goes on when you leave Settings](#long-tasks-keep-going-when-you-leave-the-page), manage skipped senders and [senders you always pick up](#when-something-was-missed), or disconnect. A mailbox Relio can no longer sign in to has **Enter the password** beside it. **Look through another year** covers every mailbox. See [Find documents in your email](#find-documents-in-your-email).
- **Phone** opens **Show the code**, iPhone keys and **Set up sharing from your phone**. See [Add from your phone](#add-from-your-phone).
- **File passwords** shows how many are saved. See [Saved file passwords](#saved-file-passwords).
- **AI reading** shows the service in use. See [Let AI read a receipt](#let-ai-read-a-receipt).

**Tax return**

- **People** lets you add a spouse or child. Press a name to correct it, the date of birth or, for your spouse, the year you married. You can remove anyone except yourself, but only if they have no records.
- **Tax rules** opens the reliefs, limits and rates behind your estimate. See [See and change the tax rules](#see-and-change-the-tax-rules).

**Safety**

- **Backup** shows the latest backup or off-site copy. Open it for both, including problems and how to fix them. Home also says so under **To do** if backups fail or stop, or when only the off-site copy failed. See [Keep a copy away from the server](#keep-a-copy-of-the-backup-away-from-the-server), [Back up](../README.md#back-up) and [Restore](../README.md#restore).
- **Sign-in** lists the ways in. With only a password set up, open it for the Google and passkey guides. Otherwise it shows how you signed in, the allowed Google addresses and when each passkey was added and last used. Google addresses are set on the server. Open **Technical details** for setup errors.
  - **Add a passkey** is shown when Relio is open at its HTTPS address. Otherwise one line says what passkeys need.
  - **Remove** stops a passkey at once and signs out every device that signed in with it. **Undo**, in the message shown for about 10 seconds, puts it back. Removing the passkey you signed in with asks first, then signs you out, with no Undo.
  - Removing a Google address from the server's list signs that person out. Neither changes the password or signs anyone else out.
- **Keeping documents** shows when each year can be reviewed. See [Keep documents for 7 years](#keep-documents-for-7-years).

**Sign out** is beside the Settings title. Use it on a shared computer or phone. Changing the password on the server signs out every device, however it signed in, but does not stop an iPhone key.

### Keep a copy of the backup away from the server

The daily backup stays on the server. In **Settings → Safety → Backup** you can send a copy of it somewhere else, so that losing the server does not lose the backup. The copy is encrypted before it leaves. One place at a time.

1. Under **Keep an off-site copy**, choose where.
   - **Google Drive.** Relio shows an address and a short code. Open the address on any device, type the code and press Allow. The page moves on by itself.
   - **Dropbox.** Press **Open Dropbox**, press Allow there, then paste the code Dropbox shows and press **Connect**.
   - **Other storage.** For Backblaze B2, Cloudflare R2 or any S3 storage. Type the address, the bucket, the key ID and the secret key, and press **Connect**. The secret key is hidden as you type; the eye button shows it. A field that is not right says what it should look like.
2. Relio sends a test file at once and says how it went. Then it sends the first copy.

Google Drive and Dropbox are offered once whoever runs the server has registered Relio with them. Until then one line under the choices says which is not set up on this server, and **How to set it up** opens the [guide](offsite-backups.md). The guide also says where to find the keys for other storage.

Afterwards one line says where the copy is and when the last one arrived, for example "Copy in Google Drive: 27 Dec, 02:41." A second line says how large the copy is and how many are kept, for example "Google Drive · 212 MB · 34 copies kept". Relio keeps 14 daily, 8 weekly and 12 monthly copies there, the same as on the server, and deletes older ones for good.

| The line says | What to do |
|---|---|
| **Google sign-in expired** or **Dropbox sign-in expired** | Press **Sign in again**. If Google expires every week, whoever runs the server has to publish the Google project: see the [guide](offsite-backups.md#when-google-asks-you-to-sign-in-again) |
| **The storage did not accept the keys** | Press **Enter the keys again** |
| **The bucket was not found** | Press **Enter the keys again** and check the bucket's name and the address |
| **Google Drive is switched off for your Google project** | Whoever runs the server turns on the Google Drive API: **How to turn it on** opens the [steps](offsite-backups.md#when-relio-says-google-drive-is-switched-off). Then press **Try now**. Waiting does not mend it |
| **Storage is full** | Press **Free up space**, or make room where the copy is kept |
| **Could not reach** the place, or **The copy failed** | Relio tries again every hour. **Try now** does not wait. Under **The copy failed**, **Technical details** shows what the provider said |
| **The copy did not pass its check** | The copy there is damaged. Delete the folder the line names, where the copy is kept, then press **Try now**. Relio sends a complete fresh copy |
| **The backup service has not answered** | Whoever runs the server checks that the backup container is running, then press **Try now** |

**Send a test file** checks the connection at any time, and says when the file arrived, on whichever page you are by then. **Disconnect** makes Relio forget the sign-in; the copies already there stay until you delete them yourself.

The first time you connect, open **Technical details** under the reminder to see the two keys needed to restore on another server. You need `ENCRYPTION_KEY` and `BACKUP_PASSWORD` from the server's `.env` file. Keep both in a password manager or on paper, then press **I have both**.

If **Backup** says **Off-site**, open **Technical details**. The storage set in .env is chosen and changed by whoever runs the server. A problem with that copy is written out under **Backup**.

iCloud Drive is not supported, because Apple has no sign-in a server can keep without your main Apple ID password. Use one of the places above.

## What the estimate leaves out

The estimate does not cover:

- dividends above RM100,000 a year
- profits from an LLP
- income from outside Malaysia
- shares or options from an employer
- crypto

If you have any of these, your real tax may be higher than the estimate. Keep the papers in Records and ask a licensed tax agent.

Losses carried from one year to the next are not counted. A loss from a business counts only against income of the same year.

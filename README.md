# Estimated Tax Payment Calculator

**🔗 Live app: https://alextarra.github.io/EstimatedTaxCalculator/**

A small, single-file web app for estimating quarterly federal and state tax
payments for self-employment income. No build step, no server, no dependencies
— just open the live link above, or `index.html` in any browser.

## What it does

- Keep separate settings, profits, contributions and payments for each
  **business** and **tax year**.
- Enter estimated **federal** and **state** income-tax rates (%).
- Optionally track **Solo 401(k)** contributions (employee and/or employer, each
  toggled by a checkbox). Contributions are pre-tax for **income tax only** and
  do not reduce self-employment tax.
- Enter each quarter's **net SE profit** and the **IRS** and **state payments**
  you actually made.

## How the calculation works

Based on the 2026 Form 1040-ES SE Tax and Estimated Tax worksheets, but
deliberately simplified to lean toward overpaying. Everything accumulates by
quarter.

**Self-employment tax** (on cumulative net profit) is a flat **15.3%**:

1. SE base = net profit × 92.35%.
2. SE tax = SE base × 15.3% (12.4% Social Security + 2.9% Medicare), with **no
   wage-base cap** — this overpays slightly past the Social Security maximum
   rather than risk underpaying. The 0.9% additional Medicare tax is omitted as
   negligible.
3. Half of the SE tax is deducted before income tax.

**Income tax base** = net profit − ½ SE tax − 401(k) contributions.

- Federal owed (cumulative) = income tax + SE tax.
- State owed (cumulative) = state rate × taxable base (no SE tax).

**Recommended payment this quarter** = cumulative tax owed − payments already
made in prior quarters (federal and state computed separately). A negative
figure means you've paid ahead (shown as *overpaid*).

Because it recomputes on cumulative *actual* income each quarter (rather than
assuming four equal installments), it adapts to uneven self-employment income
and targets your full liability by each period — so you'll slightly overpay
rather than underpay.

## Usage

Open the live app or `index.html`. The calculator saves your entries in
`localStorage` and remembers your last business and the last year you viewed
for each business. Use the same browser profile and address each time.
The live site and a local file have separate storage.

**Upgrading from the original calculator** loads your saved settings and
all four quarters under **Default → 2026**, even if you first upgrade in a
later year. The original `estTaxCalc.v3` entry stays in the browser as a
backup. The calculator uses `estTaxCalc.v4` for subsequent edits, resets and
deletions. Clearing browser data removes both copies.

- Choose **+ Add** beside **Business** to create a business for the selected
  year. Use **+ Add** beside **Tax year** to add a year to that business.
- New records start with default settings and zero amounts. The year selector
  keeps records separate. The calculation method and default Solo 401(k)
  limit are the same for all years, so check your settings for each year.
- **Reset year** restores the defaults for the selected business and year.
  The trash button beside **Tax year** deletes just that year. The one beside
  **Business** deletes that business and all its years. Each requires confirmation.

## Export a business report

Select a business and click **Export all years (HTML)**. The downloaded file
opens offline and includes only that business, with an annual overview and
quarterly details for every saved year, oldest first. Contributions marked
**Off** are excluded from the figures. Exporting leaves your entries and
current selection unchanged.

To save a PDF, open the downloaded report in your browser and choose **Print**
then **Save as PDF**. The print layout starts each subsequent year on a new page.
Keep the downloaded file private since it contains your financial information.

## Browser tests

The app runs without dependencies. To run the optional Playwright tests with
Node.js and npm, use the following commands from the repository root.

```sh
npm install --no-save --no-package-lock @playwright/test
npx playwright install chromium
npx playwright test index.spec.js
```

## Disclaimer

This is a simplified estimator. It does not model tax brackets, itemized
deductions, W-2 withholding, contribution limits, or niche credits/exclusions.
The goal is to land close — slightly over or slightly under. Consult a tax
professional for filing decisions.

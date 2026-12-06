// Generates the StrataFlow Portal topic guides in website/guides/ from the
// content below, with consistent layout, breadcrumbs and structured data
// (Article + FAQPage + BreadcrumbList). Run: node scripts/build-guides.mjs
//
// Facts must match oc-core/src/law.js (the portal's legal engine). Keep answers
// short and self-contained: search engines and AI assistants quote them.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const OUT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'website', 'guides');
const SITE = 'https://strataflow.work';
const UPDATED = '2026-12-06';
const UPDATED_TEXT = '6 December 2026';
const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const strip = (s) => s.replace(/<span class="s">([^<]+)<\/span>/g, '($1)').replace(/<[^>]+>/g, '').replace(/\s+/g, ' ').trim();
const s = (ref) => `<span class="s">${ref}</span>`;

export const GUIDES = [
  {
    slug: 'self-managed-owners-corporation-victoria',
    title: 'How to run a self-managed owners corporation in Victoria',
    blurb: 'The whole job for a 3-lot OC without a manager: tiers, fees, AGMs, insurance, records and disputes.',
    existing: true, // hand-written page; summary and FAQ below are used for llms-full.txt only
    summary: 'A Victorian owners corporation with 3 to 9 lots (tier 4) does not need a manager (s 119), but its lot owners must hold an AGM in any year the OC receives or pays out money, no more than 15 months apart (s 69) with 14 days\' notice (s 72), set a budget and fees by lot liability (s 23, s 28), give fee notices in the approved form (s 31), insure the buildings and hold at least $20 million public liability (s 59, s 60(3)), value the buildings every 5 years (s 65), keep a register and records for 7 years (s 145, s 147), issue OC certificates within 10 business days (s 151) and follow Part 10 for breaches. Two-lot owners corporations (tier 5) are exempt from most of these (s 7A).',
    faq: [
      ['Can an owners corporation in Victoria be run without a manager?', 'Yes. Only tier 1 owners corporations (more than 100 occupiable lots) must appoint a manager (s 119). Smaller owners corporations can be run by their lot owners, who must still meet the Act’s obligations.'],
      ['What insurance must a 3-lot owners corporation have?', 'Reinstatement and replacement building insurance (s 59), public liability insurance of at least $20 million (s 60(3)), and a building valuation at least every 5 years (s 65).'],
    ],
  },
  {
    slug: 'owners-corporation-fee-notice-victoria',
    title: 'Owners corporation fee notices in Victoria',
    seoTitle: 'Owners Corporation Fee Notice (Victoria): Rules and Approved Form',
    description: 'What a Victorian owners corporation fee notice must contain, the 28-day payment period, final fee notices, interest and VCAT recovery — with section references.',
    blurb: 'The approved form, 28 days to pay, final fee notices, interest and VCAT.',
    summary: `In Victoria an owners corporation charges fees with a <strong>fee notice in the approved form</strong> ${s('s 31')}. The lot owner has <strong>28 days</strong> to pay. If the fees are still unpaid 28 days after the fee notice, the owners corporation may give a <strong>final fee notice</strong>, and if they are still unpaid 28 days after that it may apply to <strong>VCAT</strong> ${s('s 32, s 163')}. Interest can be charged only if a general meeting has resolved to charge it, at no more than the Penalty Interest Rates Act rate ${s('s 29')}. Two-lot owners corporations are exempt from the approved-form rules ${s('s 7A')}.`,
    body: `
      <h2 id="who-pays">How fees are worked out</h2>
      <p>Annual fees are set by resolution, usually when the budget is approved at the AGM ${s('s 23')}, and each lot pays in proportion to its <strong>lot liability</strong> on the plan of subdivision ${s('s 28')}. Special (extraordinary) fees for unexpected costs are also based on lot liability, except that works mainly for some lots are charged so that the lots that benefit more pay more ${s('s 24')}.</p>

      <h2 id="contents">What the approved fee notice must contain</h2>
      <p>Consumer Affairs Victoria publishes the approved form. The layout may change, but every element must be present and nothing else may be added except reference numbers, manager or contact details, and website and email details. A notice that differs from the approved form may be invalid.</p>
      <ul>
        <li>The title <strong>“Owners corporation fee notice”</strong> and the date of the notice.</li>
        <li>“Invoice” or “Tax invoice” and any tax details.</li>
        <li><strong>From:</strong> the owners corporation's name, plan number, ABN, contact person, address and telephone number.</li>
        <li><strong>To:</strong> the lot owner's name, lot number and lot address, and their postal address if different.</li>
        <li>A table of each fee with its <strong>date due</strong>, description and amount, and the <strong>total amount payable</strong>; a statement that amounts include GST unless otherwise specified.</li>
        <li>“Payment is due within <strong>28 days</strong> after the date of this notice or by the due date specified below.”</li>
        <li>The <strong>annual interest rate</strong> (0% if no interest is charged) and a statement that it is calculated under the <em>Penalty Interest Rates Act 1983</em>.</li>
        <li>Payment details, and the <strong>“Important information on fees and charges”</strong> section: enquiries, payment plans and financial hardship (National Debt Helpline 1800 007 007), and the dispute options — internal process, the Dispute Settlement Centre of Victoria and VCAT.</li>
      </ul>
      <p>If there is more than one due date, the first must be at least 28 days after the notice is given.</p>

      <h2 id="final">The final fee notice</h2>
      <p>If a fee is still unpaid 28 days after the fee notice, the owners corporation may give a <strong>final fee notice</strong>, also in an approved form ${s('s 32')}. It lists the unpaid fees, charges and interest, says they must be paid <strong>immediately</strong>, states the interest that will accrue per day, and says that if payment is not received within 28 days the owners corporation intends to take action under Part 11 of the Act, including applying to VCAT.</p>

      <h2 id="timeline">The arrears timeline</h2>
      <div class="table-wrap"><table>
        <thead><tr><th>Step</th><th>When</th><th>Section</th></tr></thead>
        <tbody>
          <tr><td>Fee notice given</td><td>Day 0 — at least 28 days before the first due date</td><td>s 31</td></tr>
          <tr><td>Final fee notice may be given</td><td>If unpaid 28 days after the fee notice</td><td>s 32</td></tr>
          <tr><td>VCAT application may be made</td><td>If unpaid 28 days after the final fee notice</td><td>s 32, s 163</td></tr>
        </tbody>
      </table></div>
      <p>An owners corporation can only start a VCAT proceeding if a resolution authorises it ${s('s 18')}: an <strong>ordinary resolution</strong> if the amount claimed is no more than twice the current annual fees, otherwise a <strong>special resolution</strong>. Two-lot owners corporations are exempt ${s('s 7A')}.</p>
      <p>An owner in arrears cannot vote on ordinary resolutions. Arrears paid in cash count up to the time of the vote; other payments count only if made at least 4 business days before ${s('s 89B')}. A fee is in arrears only once the due date on its fee notice has passed.</p>

      <h2 id="interest">Interest on overdue fees</h2>
      <p>An owners corporation does not have to charge interest. If it wants to, a general meeting must resolve to charge it, and the rate cannot exceed the rate fixed under the <em>Penalty Interest Rates Act 1983</em> ${s('s 29')}. The owners corporation may waive interest in a particular case.</p>

      <h2 id="giving">How notices can be given</h2>
      <p>Fee notices can be given electronically to an owner who has agreed to receive notices that way (<em>Electronic Transactions (Victoria) Act 2000</em>), by post to the owner's address for service, or by hand. Notices about breaches under Part 10 can be given by post to the lot or to the address for service, by hand, in the lot's letterbox, or by leaving them with an occupier apparently over 16 ${s('s 158')}. Keep fee notices as records for 7 years ${s('s 145')}.</p>

      <h2 id="voting">Arrears and voting</h2>
      <p>A lot owner in arrears cannot vote except on special or unanimous resolutions. Arrears count as paid only if paid in cash, or otherwise at least 4 business days before the vote ${s('s 89B')}.</p>`,
    faq: [
      ['How long does a lot owner have to pay an owners corporation fee notice in Victoria?', 'At least 28 days. The fee notice must be in the approved form and the first due date must be at least 28 days after the notice is given (Owners Corporations Act 2006 s 31).'],
      ['When can an owners corporation send a final fee notice?', 'When a fee is still unpaid 28 days after the fee notice was given. The final fee notice must be in the approved form and says the owners corporation intends to apply to VCAT if the amount is not paid within 28 days (s 32).'],
      ['Can an owners corporation charge interest on late fees?', 'Only if a general meeting has resolved to charge interest, and at no more than the rate under the Penalty Interest Rates Act 1983 (s 29). If no interest is charged, the fee notice shows 0%.'],
      ['Can fee notices be sent by email?', 'Yes, to lot owners who have agreed to receive notices electronically. Others must be sent by post or given in person.'],
      ['Do two-lot owners corporations have to use the approved fee notice?', 'No. Tier 5 (two-lot) owners corporations are exempt from sections 31 and 32 (s 7A), although a clear written notice is still good practice.'],
    ],
    related: ['self-managed-owners-corporation-victoria', 'owners-corporation-agm-victoria', 'two-lot-owners-corporation-victoria'],
  },
  {
    slug: 'owners-corporation-agm-victoria',
    title: 'Running an owners corporation AGM in Victoria',
    seoTitle: 'Owners Corporation AGM Requirements in Victoria (Small OCs)',
    description: 'AGM rules for small Victorian owners corporations: 15-month limit, 14 days’ notice and what it must include, agenda, quorum, proxies, voting and interim resolutions.',
    blurb: 'The 15-month rule, 14 days’ notice, agenda, quorum, proxies and voting.',
    summary: `A Victorian owners corporation with 3 or more lots must hold an <strong>annual general meeting</strong> in any year it receives or pays out money — in practice every year — with no more than <strong>15 months</strong> between AGMs ${s('s 69')}. Each lot owner must get at least <strong>14 days' written notice</strong> including the agenda, the financial statements, the proposed budget and the right to appoint a proxy ${s('s 72')}. The quorum is 50% of the lots or of the lot entitlement ${s('s 77')}; without a quorum the meeting can proceed but its resolutions are <strong>interim</strong> ${s('s 78')}. Two-lot owners corporations are exempt ${s('s 7A')}.`,
    body: `
      <h2 id="when">When to hold it</h2>
      <p>No more than 15 months may pass between AGMs ${s('s 69')}. Many small owners corporations hold the AGM a few months after the end of the financial year, once the financial statements are ready.</p>

      <h2 id="notice">The notice: at least 14 days, with the right contents</h2>
      <p>Give every lot owner written notice at least 14 days before the meeting ${s('s 72')}. Include:</p>
      <ul>
        <li>the date, time and place of the meeting;</li>
        <li>the agenda and the full text of any special or unanimous resolution;</li>
        <li>the financial statements and the proposed budget;</li>
        <li>a statement that the owner may appoint a proxy, and a proxy form;</li>
        <li>any reports the Act requires to be presented, such as a valuer's report.</li>
      </ul>

      <h2 id="agenda">What goes on the agenda</h2>
      <p>The AGM agenda covers the financial statements, the proposed budget and fees, the insurance the owners corporation holds, fees fixed during the year, any delegations, elections (chairperson, secretary and any committee) and reports required by the Act ${s('s 71')}. Add any motions the owners want to decide.</p>

      <h2 id="voting">Quorum, votes and resolutions</h2>
      <ul>
        <li><strong>Quorum:</strong> 50% of the total number of lots, or if that is not reached, 50% of the total lot entitlement ${s('s 77')}.</li>
        <li><strong>No quorum:</strong> the meeting may continue but resolutions are interim. Send the minutes and interim resolutions to all owners within 14 days; they take effect after 29 days. If notice of a special general meeting is given within those 29 days, they take effect only if confirmed at that meeting — or, if the meeting is not held within 28 days of its notice, at the end of those 28 days ${s('s 78(4)')}.</li>
        <li><strong>Votes:</strong> one vote for each lot ${s('s 87')}. A special resolution needs 75% of the total votes ${s('s 96')}.</li>
        <li><strong>Arrears:</strong> an owner in arrears cannot vote except on special or unanimous resolutions, unless the arrears were paid in cash or at least 4 business days before the meeting ${s('s 89B')}.</li>
        <li><strong>Proxies:</strong> must be in the prescribed form, name an individual and be delivered to the secretary before the meeting; they lapse after 12 months. In an owners corporation of 20 or fewer lots a person may hold a proxy for only one other owner ${s('s 89C, s 89D')}.</li>
      </ul>

      <h2 id="after">After the meeting</h2>
      <p>Keep minutes of the meeting ${s('s 81')} and send them to the owners — within 14 days if there were interim resolutions ${s('s 78')}. Keep the minutes as records for 7 years; ballot papers and proxies have shorter retention periods ${s('s 145')}.</p>

      <h2 id="ballots">Ballots between meetings</h2>
      <p>Decisions can also be made by ballot, with at least 14 days' notice before the closing date and the text of the motion ${s('s 85')}. For a 3-lot owners corporation, a ballot is often the simplest way to decide something between AGMs. It does not replace the AGM itself.</p>`,
    faq: [
      ['How much notice is needed for an owners corporation AGM in Victoria?', 'At least 14 days’ written notice to each lot owner, including the agenda, financial statements, proposed budget, the text of any special or unanimous resolutions, and the right to appoint a proxy (Owners Corporations Act 2006 s 72).'],
      ['How often must an owners corporation hold an AGM?', 'Every year in which the owners corporation receives or pays out money (s 69(1)) — which is almost every year — with no more than 15 months between annual general meetings (s 69(2)). Two-lot (tier 5) owners corporations are exempt.'],
      ['What is the quorum for an owners corporation meeting?', '50% of the total number of lots, or if that is not reached, 50% of the total lot entitlement (s 77). Without a quorum, resolutions are interim and take effect after 29 days unless challenged (s 78).'],
      ['Can an owner in arrears vote at the AGM?', 'Not on ordinary resolutions, unless the arrears were paid in cash or at least 4 business days before the meeting. They can still vote on special and unanimous resolutions (s 89B).'],
    ],
    related: ['self-managed-owners-corporation-victoria', 'owners-corporation-fee-notice-victoria', 'two-lot-owners-corporation-victoria'],
  },
  {
    slug: 'owners-corporation-certificate-victoria',
    title: 'Owners corporation certificates in Victoria',
    seoTitle: 'Owners Corporation Certificate (Victoria): 10 Business Days, Fees',
    description: 'On a sale, a Victorian owners corporation must issue its certificate within 10 business days of the application and fee. What it covers and how fees are capped.',
    blurb: 'Issuing the s 151 certificate on a sale: 10 business days, fee caps, what it covers.',
    summary: `When a lot is sold, the buyer's or seller's conveyancer applies for an <strong>owners corporation certificate</strong>. The owners corporation must issue it, with the prescribed attachments, within <strong>10 business days</strong> of receiving the application and the prescribed fee ${s('s 151')}. The fee is <strong>capped by the Owners Corporations Regulations 2018</strong> in fee units, with higher caps for faster turnaround and a lower cap for an additional certificate ordered at the same time.`,
    body: `
      <h2 id="why">Why it matters</h2>
      <p>The certificate tells a buyer what they are taking on: the fees for the lot and whether any are unpaid, special levies, planned works, insurance, rules and the owners corporation's funds and liabilities. It is normally attached to the vendor's statement for the sale, so a late certificate can hold up a sale.</p>

      <h2 id="deadline">The 10-business-day deadline</h2>
      <p>The clock starts when the owners corporation has both the application and the fee ${s('s 151')}. Business days exclude weekends and Victorian public holidays. Faster turnarounds can be offered at higher capped fees.</p>

      <h2 id="contents">What the certificate covers</h2>
      <ul>
        <li>The fees and charges for the lot, how they are paid, and any amount unpaid;</li>
        <li>any special fees or levies struck, and repairs, maintenance or other works planned or under way;</li>
        <li>the owners corporation's insurance;</li>
        <li>any maintenance plan and maintenance fund;</li>
        <li>the rules, and any changes not yet recorded;</li>
        <li>the owners corporation's funds and liabilities, contracts, leases and licences, and notices or orders served on it;</li>
        <li>whether there is a manager, and resolutions from the last AGM, with the prescribed attachments.</li>
      </ul>

      <h2 id="fees">The fee</h2>
      <p>The maximum fee is set in fee units, which are re-indexed every 1 July, so the dollar cap changes each financial year. Check the current fee unit value before quoting a fee. The fee is owners corporation income and belongs in its accounts.</p>

      <h2 id="small">How small owners corporations handle it</h2>
      <p>For a self-managed owners corporation the secretary usually prepares the certificate from the register and the accounts. Keeping the register, the accounts and the insurance details up to date makes it a short job ${s('s 147, s 148')}.</p>`,
    faq: [
      ['How long does an owners corporation have to issue a certificate in Victoria?', '10 business days after receiving the application and the prescribed fee (Owners Corporations Act 2006 s 151). Business days exclude weekends and Victorian public holidays.'],
      ['How much can an owners corporation charge for a certificate?', 'No more than the maximum set by the Owners Corporations Regulations 2018 in fee units. Faster turnaround has a higher cap, and an additional certificate ordered at the same time has a lower one. The dollar amount changes each 1 July when fee units are re-indexed.'],
      ['Who asks for an owners corporation certificate?', 'Usually the seller’s or buyer’s conveyancer or lawyer when a lot is sold, because the certificate is attached to the vendor’s statement.'],
    ],
    related: ['self-managed-owners-corporation-victoria', 'owners-corporation-fee-notice-victoria', 'owners-corporation-agm-victoria'],
  },
  {
    slug: 'two-lot-owners-corporation-victoria',
    title: 'Two-lot owners corporations in Victoria (tier 5)',
    seoTitle: 'Two-Lot Owners Corporation in Victoria: What Applies (Tier 5)',
    description: 'A two-lot owners corporation in Victoria is tier 5 and exempt from AGMs, approved fee notices, compulsory insurance and the register. What still applies.',
    blurb: 'What tier 5 is exempt from, what still applies, and what is still wise.',
    summary: `A Victorian owners corporation created by a <strong>two-lot subdivision</strong> (or one that provides services only) is <strong>tier 5</strong> ${s('s 7')}. It is exempt from many obligations ${s('s 7A')}, including the AGM and meeting rules, the approved fee notice and final notice ${s('s 31, s 32')}, compulsory insurance and valuations ${s('s 59–62, s 65')}, the records and register rules, and the Part 10 grievance procedure. For a two-lot owners corporation, a <strong>special resolution means both lots agree</strong>.`,
    body: `
      <h2 id="exempt">What a two-lot owners corporation is exempt from</h2>
      <ul>
        <li>The rule on starting legal proceedings by resolution ${s('s 18')}.</li>
        <li>Approved-form fee notices and final fee notices ${s('s 31, s 32')}.</li>
        <li>Compulsory building and public liability insurance and 5-yearly valuations ${s('s 59–62, s 65')}.</li>
        <li>The arrears voting restrictions and the special and interim special resolution rules ${s('s 89A, s 89B, s 95–97')}.</li>
        <li>The accounts, audit, maintenance plan and maintenance fund rules.</li>
        <li>The first meeting, AGM, special general meeting, meeting procedure and ballot rules.</li>
        <li>The records and register rules, and the Part 10 grievance procedure.</li>
      </ul>

      <h2 id="applies">What still applies</h2>
      <ul>
        <li>The owners corporation still exists and must manage, repair and maintain the common property ${s('s 4, s 46')}.</li>
        <li>It must have a chairperson ${s('s 98')}.</li>
        <li>Fees are still shared by lot liability ${s('s 28')}, and the rules — usually the model rules — still apply.</li>
        <li>Any decision that would need a special resolution needs <strong>both lots</strong> to agree ${s('s 7A')}.</li>
      </ul>

      <h2 id="wise">What is still wise</h2>
      <ul>
        <li><strong>Insurance:</strong> make sure each owner's policy covers any shared structures, driveways or common property.</li>
        <li><strong>A short written agreement</strong> on how costs are shared and who looks after what.</li>
        <li><strong>Simple records</strong> of money spent and decisions made — they help when a lot is sold.</li>
      </ul>

      <h2 id="three">If there are three or more lots</h2>
      <p>With 3 to 9 occupiable lots the owners corporation is tier 4, and the AGM, approved fee notices, insurance, valuation and register rules apply. See <a href="/guides/self-managed-owners-corporation-victoria">how to run a self-managed owners corporation in Victoria</a>.</p>`,
    faq: [
      ['Does a two-lot owners corporation in Victoria need an AGM?', 'No. Tier 5 owners corporations (two-lot subdivisions and services-only owners corporations) are exempt from the AGM and meeting rules (Owners Corporations Act 2006 s 7A).'],
      ['Does a two-lot owners corporation need insurance?', 'It is exempt from the compulsory owners corporation insurance and valuation sections (s 59–62 and s 65), but each owner should make sure their policy covers shared structures and any common property.'],
      ['What is a special resolution in a two-lot owners corporation?', 'A unanimous resolution: both lots must agree (s 7A).'],
      ['Which tier is a two-lot owners corporation?', 'Tier 5 (s 7). Three to nine occupiable lots is tier 4.'],
    ],
    related: ['self-managed-owners-corporation-victoria', 'owners-corporation-fee-notice-victoria', 'owners-corporation-agm-victoria'],
  },
  {
    slug: 'owners-corporation-without-a-manager-victoria',
    title: 'Running an owners corporation without a manager: fees, bank account and authority (Q&A)',
    seoTitle: 'Owners Corporation Without a Manager in Victoria: Fees, Bank Account & Authority',
    description: 'Can Victorian lot owners levy fees, give fee notices and open the OC bank account without a registered manager? Yes — what the Owners Corporations Act 2006 actually requires.',
    blurb: 'Who can levy fees, open the bank account and act for the OC when there is no manager — with the sections that say so.',
    summary: `A small Victorian owners corporation does <strong>not</strong> need a registered manager. Only a tier 1 owners corporation (more than 100 lots) must appoint one, and even it can opt out by special resolution ${s('s 119')}. The owners corporation itself fixes fees ${s('s 23')}, gives fee notices ${s('s 31')} and may open and operate its own bank account in its own name ${s('s 27')}. Registration is required only for someone who carries out manager functions <strong>for a fee or reward</strong> ${s('s 178')}. Without a manager, the OC acts through office holders or lot owners it authorises by resolution at a general meeting or by written instrument ${s('s 11')}.`,
    body: `
      <h2 id="need-manager">Do we need a registered owners corporation manager?</h2>
      <p>No, unless the owners corporation is tier 1. A tier 1 owners corporation must appoint a manager, but may opt out by special resolution ${s('s 119(1), (1A)')}. Tier 2, 3, 4 and 5 owners corporations <em>may</em> appoint a manager — it is optional ${s('s 119(1C)')}. An owners corporation is managed by or under the direction of its lot owners ${s('s 11(1)')}.</p>

      <h2 id="fees">Can lot owners levy fees and send fee notices without a manager?</h2>
      <p>Yes. The <strong>owners corporation</strong> fixes annual fees by resolution, usually when it approves the budget ${s('s 23')}, and it is the owners corporation that must give each lot owner a fee notice in the approved form ${s('s 31')}. Nothing in the Act reserves this to a manager. In practice the secretary or another person the OC has authorised prepares and sends the notice on the OC's behalf.</p>

      <h2 id="bank">Can we open the owners corporation's bank account ourselves?</h2>
      <p>Yes. An owners corporation may establish and operate bank accounts, and each account must be in the <strong>name of the owners corporation</strong> ${s('s 27(1)–(2)')} — for example “Owners Corporation 1 PS123456A”. All fees must be paid into a bank account of the owners corporation or of its manager ${s('s 27(3)')}; without a manager, that means the OC's own account. Fees must never be paid into a lot owner's personal account.</p>
      <p>Banks set their own account-opening requirements. They commonly ask for the plan of subdivision, the OC's ABN (if it has one) and the minutes of the general meeting that authorised the signatories. Two signatories, with two required for payments, is good practice.</p>

      <h2 id="registration">So what does the “registered manager” rule actually cover?</h2>
      <p>A person must not carry out any function as the manager of an owners corporation <strong>for fee or reward</strong> unless registered ${s('s 178')}. A manager who is paid must be registered ${s('s 119(2)')} and hold professional indemnity insurance ${s('s 119(5)')}, and the appointment must use the approved form and last no more than 3 years ${s('s 119(1D), (3)')}. Lot owners who look after their own owners corporation without payment are not managers for fee or reward.</p>

      <h2 id="pay-owner">Can we pay one of the owners to do the work?</h2>
      <p>Be careful. If a lot owner is paid to carry out manager functions, they are acting for fee or reward and would need to be registered ${s('s 178')}. Reimbursing genuine out-of-pocket costs approved by the OC is different from paying someone to manage. If you want to pay for management, appoint a registered manager.</p>

      <h2 id="authority">Who can act for the owners corporation?</h2>
      <p>The owners corporation can delegate any of its powers or functions to the committee, a manager, a lot owner, the chairperson, the secretary or an employee — <strong>by instrument or by resolution at a general meeting</strong> ${s('s 11(2)')}. A delegation by resolution is effective only if it is recorded in the minutes ${s('s 11(4)')}. Powers that need a unanimous or special resolution, or a resolution at a general meeting, cannot be delegated, nor can the power to delegate ${s('s 11(3)')}. If the OC has a committee and no other delegation is in force, the committee has the OC's delegable powers ${s('s 11(5)')}.</p>
      <p>A simple approach for a small OC: at the AGM, pass an ordinary resolution delegating to the secretary the power to give fee notices and other notices, and naming two owners as bank signatories. Keep the minutes.</p>

      <h2 id="software">Does using StrataFlow Portal make StrataFlow our manager?</h2>
      <p>No. StrataFlow Portal is software your owners corporation uses itself: your office holders prepare and send notices, record payments and keep the records. StrataFlow does not carry out manager functions for you, and it never receives or holds owners corporation money — owners pay fees straight into the OC's own bank account ${s('s 27')}.</p>

      <h2 id="when-manager">When is a manager worth it?</h2>
      <p>A registered manager can make sense for larger owners corporations, or when no owner has the time to be secretary or treasurer. For a 3-lot owners corporation, the main obligations — an AGM, approved fee notices, insurance, a valuation every 5 years and a register — are manageable by the owners themselves.</p>`,
    faq: [
      ['Does a small owners corporation in Victoria need a registered manager?', 'No. Only a tier 1 owners corporation (more than 100 lots) must appoint a manager, and it can opt out by special resolution (s 119(1), (1A)). Tiers 2 to 5 may appoint one if they wish (s 119(1C)).'],
      ['Can lot owners send fee notices without a manager?', 'Yes. The owners corporation fixes fees by resolution (s 23) and must give fee notices in the approved form (s 31). The secretary or another person the OC has authorised can prepare and send them.'],
      ['Can an owners corporation open its own bank account without a manager?', 'Yes. An owners corporation may establish and operate bank accounts, which must be in its own name, and fees must be paid into the OC\'s account or its manager\'s account (s 27).'],
      ['Who must be a registered owners corporation manager?', 'Anyone who carries out functions as the manager of an owners corporation for fee or reward (s 178). Unpaid lot owners running their own owners corporation do not need to be registered.'],
      ['How does an owners corporation authorise someone to act for it?', 'By instrument, or by resolution at a general meeting recorded in the minutes (s 11(2), (4)). Powers needing a special or unanimous resolution, or a general meeting, cannot be delegated (s 11(3)).'],
    ],
    related: ['self-managed-owners-corporation-victoria', 'owners-corporation-fee-notice-victoria', 'owners-corporation-agm-victoria'],
  },
];

const bySlug = Object.fromEntries(GUIDES.map((g) => [g.slug, g]));
const url = (slug) => `${SITE}/guides/${slug}`;

function head({ title, description, canonical, jsonld, type = 'article' }) {
  return `<!DOCTYPE html>
<html lang="en-AU">
<head>
    <meta charset="UTF-8">
    <meta name="viewport" content="width=device-width, initial-scale=1.0">
    <title>${esc(title)}</title>
    <meta name="description" content="${esc(description)}">
    <link rel="canonical" href="${canonical}">
    <link rel="alternate" hreflang="en-AU" href="${canonical}">
    <meta name="robots" content="index,follow,max-snippet:-1,max-image-preview:large">
    <meta property="og:title" content="${esc(title)}" />
    <meta property="og:description" content="${esc(description)}" />
    <meta property="og:type" content="${type}" />
    <meta property="og:url" content="${canonical}" />
    <meta property="og:locale" content="en_AU" />
    <meta property="og:site_name" content="StrataFlow" />
    <meta property="og:image" content="${SITE}/og-portal.png" />
    ${type === 'article' ? `<meta property="article:modified_time" content="${UPDATED}" />\n    ` : ''}<meta name="twitter:card" content="summary_large_image" />
    <meta name="twitter:image" content="${SITE}/og-portal.png" />
    <link rel="icon" type="image/png" sizes="32x32" href="/favicon-32.png">
    <link rel="apple-touch-icon" sizes="180x180" href="/logo-180.png">
    <link rel="preconnect" href="https://fonts.googleapis.com">
    <link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
    <link href="https://fonts.googleapis.com/css2?family=Inter:wght@400;500;600;700;800&display=swap" rel="stylesheet">
    <link rel="stylesheet" href="/guides/guide.css">
    <script type="application/ld+json">
${JSON.stringify(jsonld, null, 2)}
    </script>
</head>
<body>
<a href="#main" class="skip-link">Skip to main content</a>
<nav aria-label="Main">
    <div class="wrap nav-inner">
        <a href="/self-managed" class="logo"><img src="/logo-180.png" alt="" width="26" height="26"><span>Strata<span class="accent">Flow</span> Portal</span></a>
        <a href="/oc/?demo=1" class="btn btn-primary">Try the demo</a>
    </div>
</nav>
`;
}

const FOOT = `
<footer>
    <div class="wrap row">
        <span>© StrataFlow · General information, not legal advice.</span>
        <span><a href="/">Home</a> · <a href="/self-managed">StrataFlow Portal</a> · <a href="/guides/">Guides</a> · <a href="/oc/">Open the portal</a> · <a href="/privacy.html">Privacy</a></span>
    </div>
</footer>
</body>
</html>
`;

const CTA = `
        <div class="cta">
            <h2>Let the portal keep track</h2>
            <p><a href="/self-managed">StrataFlow Portal</a> is free software for self-managed owners corporations in Victoria. It works out these obligations from your OC's records, reminds the office holders and prepares the notices, minutes and certificates.</p>
            <div class="buttons"><a href="/oc/?demo=1" class="btn btn-primary">Try the 3-lot demo</a><a href="/self-managed" class="btn btn-secondary">About StrataFlow Portal</a></div>
        </div>`;

const NOTE = `
        <p class="note">General information about the Owners Corporations Act 2006 (Vic) and Owners Corporations Regulations 2018 as at ${UPDATED_TEXT}, not legal advice. Check <a href="https://www.consumer.vic.gov.au/housing/owners-corporations" rel="noopener">Consumer Affairs Victoria</a> for current approved forms and fee units.</p>`;

function relatedBlock(slugs) {
  return `
        <aside class="related" aria-label="Related guides">
            <h2>Related guides</h2>
            <ul>${slugs.map((sl) => `<li><a href="/guides/${sl}">${esc(bySlug[sl].title)}</a> — <span>${esc(bySlug[sl].blurb)}</span></li>`).join('')}</ul>
        </aside>`;
}

function crumbs(items) {
  return {
    '@type': 'BreadcrumbList',
    itemListElement: items.map(([name, item], i) => ({ '@type': 'ListItem', position: i + 1, name, item })),
  };
}

function guidePage(g) {
  const canonical = url(g.slug);
  const jsonld = {
    '@context': 'https://schema.org',
    '@graph': [
      {
        '@type': 'Article',
        headline: g.title,
        description: g.description,
        datePublished: UPDATED,
        dateModified: UPDATED,
        inLanguage: 'en-AU',
        image: `${SITE}/og-portal.png`,
        mainEntityOfPage: canonical,
        isPartOf: { '@type': 'CollectionPage', '@id': `${SITE}/guides/` },
        author: { '@type': 'Organization', name: 'StrataFlow', url: `${SITE}/` },
        publisher: { '@type': 'Organization', name: 'StrataFlow', logo: { '@type': 'ImageObject', url: `${SITE}/logo-512.png` } },
        about: { '@type': 'Legislation', name: 'Owners Corporations Act 2006 (Vic)', legislationJurisdiction: 'Victoria, Australia' },
        spatialCoverage: { '@type': 'State', name: 'Victoria, Australia' },
      },
      crumbs([['StrataFlow', `${SITE}/`], ['Guides', `${SITE}/guides/`], [g.title, canonical]]),
      {
        '@type': 'FAQPage',
        mainEntity: g.faq.map(([q, a]) => ({ '@type': 'Question', name: q, acceptedAnswer: { '@type': 'Answer', text: a } })),
      },
    ],
  };
  const toc = [...g.body.matchAll(/<h2 id="([^"]+)">([^<]+)<\/h2>/g)].map((m) => `<li><a href="#${m[1]}">${m[2]}</a></li>`).join('');
  return `${head({ title: g.seoTitle, description: g.description, canonical, jsonld })}
<main id="main">
<header class="hero">
    <div class="wrap">
        <p class="crumbs"><a href="/">StrataFlow</a> › <a href="/guides/">Guides</a> › ${esc(g.title)}</p>
        <h1>${esc(g.title)}</h1>
        <p class="meta">For self-managed owners corporations · Updated ${UPDATED_TEXT} · Based on the <em>Owners Corporations Act 2006</em> (Vic)</p>
        <p class="summary"><strong>In short:</strong> ${g.summary}</p>
    </div>
</header>
<div class="wrap layout">
    <aside class="toc" aria-label="Contents">
        <strong>Contents</strong>
        <ol>${toc}<li><a href="#faq">Common questions</a></li></ol>
    </aside>
    <article>${g.body}

        <h2 id="faq">Common questions</h2>
${g.faq.map(([q, a]) => `        <h3>${esc(q)}</h3>\n        <p>${esc(a)}</p>`).join('\n')}
${CTA}
${relatedBlock(g.related)}
${NOTE}
    </article>
</div>
</main>
${FOOT}`;
}

function hubPage() {
  const canonical = `${SITE}/guides/`;
  const jsonld = {
    '@context': 'https://schema.org',
    '@graph': [
      {
        '@type': 'CollectionPage',
        '@id': canonical,
        name: 'Guides for self-managed owners corporations in Victoria',
        description: 'Plain-English guides for lot owners running a small owners corporation in Victoria without a manager.',
        inLanguage: 'en-AU',
        mainEntity: {
          '@type': 'ItemList',
          itemListElement: GUIDES.map((g, i) => ({ '@type': 'ListItem', position: i + 1, url: url(g.slug), name: g.title })),
        },
      },
      crumbs([['StrataFlow', `${SITE}/`], ['Guides', canonical]]),
    ],
  };
  return `${head({ title: 'Guides for Self-Managed Owners Corporations (Victoria) | StrataFlow', description: 'Plain-English guides for running a small owners corporation in Victoria without a manager: fee notices, AGMs, OC certificates, two-lot OCs and more.', canonical, jsonld, type: 'website' })}
<main id="main">
<header class="hero">
    <div class="wrap">
        <p class="crumbs"><a href="/">StrataFlow</a> › Guides</p>
        <h1>Guides for self-managed owners corporations</h1>
        <p class="summary">Plain-English guides for lot owners running a small owners corporation in Victoria without a manager — each with references to the <em>Owners Corporations Act 2006</em>. Updated ${UPDATED_TEXT}.</p>
    </div>
</header>
<div class="wrap" style="padding: 40px 16px 72px;">
    <div class="hub">
${GUIDES.map((g) => `        <a href="/guides/${g.slug}"><strong>${esc(g.title)}</strong><span>${esc(g.blurb)}</span></a>`).join('\n')}
    </div>
${CTA.replace(/^ {8}/gm, '    ')}
</div>
</main>
${FOOT}`;
}

for (const g of GUIDES.filter((x) => !x.existing)) fs.writeFileSync(path.join(OUT, `${g.slug}.html`), guidePage(g));
fs.writeFileSync(path.join(OUT, 'index.html'), hubPage());

// Plain-text versions for AI assistants (llms-full.txt), built from the same content.
const full = GUIDES.map((g) => [
  `## ${g.title}`, `URL: ${url(g.slug)}`, '', strip(g.summary), '',
  ...g.faq.map(([q, a]) => `Q: ${q}\nA: ${a}\n`),
].join('\n')).join('\n');
const intro = `# StrataFlow Portal — guides for self-managed owners corporations (Victoria)

> Full-text answers from StrataFlow's guides for lot owners running a small owners
> corporation in Victoria without a manager. Based on the Owners Corporations Act 2006 (Vic)
> and Owners Corporations Regulations 2018, as at ${UPDATED_TEXT}. General information, not legal advice.
> Product: StrataFlow Portal (free) — ${SITE}/self-managed · Guides index: ${SITE}/guides/

`;
fs.writeFileSync(path.join(OUT, '..', 'llms-full.txt'), intro + full);
console.log('Wrote', GUIDES.length - 1, 'guides + hub');

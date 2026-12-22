// ILLUSTRATIVE DAILY FIXTURES — NOT ACTUAL MEDIA COVERAGE.
//
// GSC's 16 and 18 December 2026 reports were not supplied to the build, so
// these fixtures reproduce the report STRUCTURE (sections, record counts,
// article-vs-edition dates, EN/BM headlines, repeated coverage) with neutral,
// generic sample wording. They carry no source URLs, no figures and no
// quotations, and use generic media titles. Every record is bannered as demo
// content in the UI and in exports. Replace them by importing the real GSC
// reports from Admin → Import Daily (the edition is replaced, not duplicated).
//
// Record counts for 18 Dec follow SOW §8: 3 key highlights (Penang Ferry,
// Bank Muamalat, Boustead Plantations), 5 front-page records, 10 records in
// each company media table.

const EN = 'English business daily (sample)'
const EN2 = 'English daily (sample)'
const BM = 'Akhbar harian Bahasa Malaysia (sample)'
const WEB = 'Online news portal (sample)'
const ZH = 'Chinese-language daily (sample)'
const WIRE = 'National news agency (sample)'

const DEMO_NOTE =
  'Illustrative demonstration content in the GSC report structure. Not actual media coverage — replace by importing the GSC-approved report.'

let n = 0
const id = (p) => `${p}${++n}`

function row(date, headline, company_id, company_label, media, lang = 'en', cluster = '') {
  return { id: id('r'), date, headline, lang, company_id, company_label, media, url: '', cluster }
}


// Navigation placeholders for the presentation week (Mon 14 – Mon 21 Dec 2026).
// They show "awaiting GSC report" — never a zero-news day — and are replaced
// when the real report is imported and published.
const DOW = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday']
const PLACEHOLDERS = ['2026-12-14', '2026-12-15', '2026-12-17', '2026-12-19', '2026-12-20', '2026-12-21'].map((date) => {
  const d = new Date(date + 'T00:00:00Z')
  const prev = new Date(d.getTime() - 86400000).toISOString().slice(0, 10)
  return {
    id: `D-${date}`,
    edition_date: date,
    period_start: prev,
    period_end: date,
    status: 'placeholder',
    is_demo: 1,
    demo_note: `Placeholder for the ${DOW[d.getUTCDay()]} ${d.getUTCDate()} December 2026 edition. No content is shown until the GSC-approved report is imported and published.`,
    data: { report_time: '', highlights: [], front_page: [], mmc_table: [], others_table: [] },
  }
})

export const DAILY_EDITIONS = [
  {
    id: 'D-2026-12-16',
    edition_date: '2026-12-16',
    period_start: '2026-12-15',
    period_end: '2026-12-16',
    status: 'published',
    is_demo: 1,
    demo_note: DEMO_NOTE,
    data: {
      report_time: '08:45',
      highlights: [
        {
          id: 'h16-1', group: 'mmc', headline: 'Port of Tanjung Pelepas transhipment volumes in focus as regional carriers reshuffle services',
          lang: 'en', company_ids: ['ptp'], source_company_label: 'PTP', publisher: EN, article_date: '2026-12-15', url: '', cluster: 'ptp-transhipment',
          brief: 'Coverage on transhipment activity at the Port of Tanjung Pelepas and how shipping-line service changes in the region are being reported.',
          insight: 'Transhipment share is a core competitive measure for PTP against regional hubs; carrier network changes should be tracked for throughput and berth-planning implications.',
        },
        {
          id: 'h16-2', group: 'mmc', headline: 'Malakoff power-plant operations and fuel-cost exposure discussed in sector coverage',
          lang: 'en', company_ids: ['malakoff'], source_company_label: 'Malakoff', publisher: EN, article_date: '2026-12-16', url: '', cluster: 'malakoff-fuel',
          brief: 'Sector coverage referencing Malakoff in a wider discussion of independent power producers and fuel-cost pass-through.',
          insight: 'Fuel-cost recovery mechanisms remain the key earnings sensitivity for Malakoff; monitor any regulatory commentary on pass-through timing.',
        },
        {
          id: 'h16-3', group: 'drb_hicom', headline: 'Proton year-end sales campaign and model line-up covered across outlets',
          lang: 'en', company_ids: ['proton'], source_company_label: 'Proton', publisher: EN2, article_date: '2026-12-15', url: '', cluster: 'proton-yearend',
          brief: 'Coverage on Proton’s year-end sales campaign and the models featured.',
          insight: 'Year-end campaigns support DRB-HICOM’s automotive volumes; monitor dealer-stock and incentive commentary into the new year.',
        },
        {
          id: 'h16-4', group: 'tradewinds', headline: 'BERNAS rice supply arrangements noted ahead of the year-end period',
          lang: 'en', company_ids: ['bernas'], source_company_label: 'BERNAS', publisher: WIRE, article_date: '2026-12-16', url: '', cluster: 'bernas-supply',
          brief: 'Coverage referencing BERNAS in the context of national rice supply arrangements.',
          insight: 'Food-security coverage carries reputational weight for Tradewinds Group; track any policy statements on supply and pricing.',
        },
      ],
      front_page: [
        { id: 'f16-1', date: '2026-12-16', headline: 'Ringgit and government bond market wrap', lang: 'en', media: EN, attachment: null },
        { id: 'f16-2', date: '2026-12-16', headline: 'Year-end investment approvals in manufacturing', lang: 'en', media: EN2, attachment: null },
        { id: 'f16-3', date: '2026-12-16', headline: 'Harga minyak sawit dan unjuran eksport', lang: 'ms', media: BM, attachment: null },
        { id: 'f16-4', date: '2026-12-16', headline: 'Data-centre power demand in southern Johor', lang: 'en', media: EN, attachment: null },
      ],
      mmc_table: [
        row('2026-12-15', 'Port of Tanjung Pelepas transhipment volumes in focus as regional carriers reshuffle services', 'ptp', 'PTP', EN, 'en', 'ptp-transhipment'),
        row('2026-12-16', 'PTP: perubahan rangkaian syarikat perkapalan serantau', 'ptp', 'PTP', BM, 'ms', 'ptp-transhipment'),
        row('2026-12-16', 'Malakoff power-plant operations and fuel-cost exposure discussed in sector coverage', 'malakoff', 'Malakoff', EN, 'en', 'malakoff-fuel'),
        row('2026-12-16', 'Johor Port supports industrial cargo for Pasir Gudang manufacturers', 'johor_port', 'Johor Port', EN2),
        row('2026-12-15', 'Gas Malaysia customer connections in industrial areas', 'gas_malaysia', 'Gas Malaysia', WEB),
        row('2026-12-16', 'Alam Flora kutipan sisa pepejal menjelang cuti akhir tahun', 'alam_flora', 'Alam Flora', BM, 'ms'),
        row('2026-12-16', 'Senai Airport City industrial park enquiries from technology investors', 'sac', 'Senai Airport City', EN),
        row('2026-12-15', 'MMC Group community programme in Johor', 'mmc_corp', 'MMC Corporation', ZH, 'zh'),
      ],
      others_table: [
        row('2026-12-15', 'Proton year-end sales campaign and model line-up covered across outlets', 'proton', 'Proton', EN2, 'en', 'proton-yearend'),
        row('2026-12-16', 'Kempen jualan akhir tahun Proton', 'proton', 'Proton', BM, 'ms', 'proton-yearend'),
        row('2026-12-16', 'DRB-HICOM group strategy noted in conglomerate sector review', 'drb_hicom', 'DRB-HICOM', EN),
        row('2026-12-16', 'Bank Muamalat community financing programme', 'bank_muamalat', 'Bank Muamalat', WEB),
        row('2026-12-16', 'BERNAS rice supply arrangements noted ahead of the year-end period', 'bernas', 'BERNAS', WIRE, 'en', 'bernas-supply'),
        row('2026-12-15', 'Pos Malaysia peak-season parcel handling', 'pos_malaysia', 'Pos Malaysia', EN2),
        row('2026-12-16', 'Tradewinds plantation replanting programme', 'tradewinds', 'Tradewinds', EN),
      ],
    },
  },
  {
    id: 'D-2026-12-18',
    edition_date: '2026-12-18',
    period_start: '2026-12-17',
    period_end: '2026-12-18',
    status: 'published',
    is_demo: 1,
    demo_note: DEMO_NOTE,
    data: {
      report_time: '08:40',
      highlights: [
        {
          id: 'h18-1', group: 'mmc', headline: 'Penang ferry services: operations and passenger arrangements in focus',
          lang: 'en', company_ids: ['penang_port'], source_company_label: 'Penang Port (Penang Ferry)', publisher: EN2, article_date: '2026-12-17', url: '', cluster: 'penang-ferry',
          brief: 'Coverage on the cross-channel ferry service between George Town and Butterworth, covering service arrangements and the passenger experience.',
          insight: 'Ferry reliability is highly visible to the public and to policymakers, and shapes perception of Penang Port’s service delivery. Monitor follow-up reporting and any official statements.',
        },
        {
          id: 'h18-2', group: 'drb_hicom', headline: 'Bank Muamalat outlines digital banking and financing priorities',
          lang: 'en', company_ids: ['bank_muamalat'], source_company_label: 'Bank Muamalat', publisher: EN, article_date: '2026-12-18', url: '', cluster: 'muamalat-digital',
          brief: 'Coverage on Bank Muamalat’s stated priorities for digital channels and financing growth.',
          insight: 'Relevant to DRB-HICOM’s financial-services earnings mix. Read alongside funding-cost pressure flagged in recent Weekly Briefs.',
        },
        {
          id: 'h18-3', group: 'tradewinds', headline: 'Boustead Plantations: estate operations and production outlook',
          lang: 'en', company_ids: ['boustead_plantations'], source_company_label: 'Boustead Plantations', publisher: EN, article_date: '2026-12-17', url: '', cluster: 'bplant-outlook',
          brief: 'Coverage on Boustead Plantations’ estate operations and the production outlook into the next season.',
          insight: 'Read-through to the Group’s plantation exposure to crude palm oil prices and weather. Group mapping of Boustead Plantations is to be confirmed with GSC.',
        },
      ],
      front_page: [
        { id: 'f18-1', date: '2026-12-18', headline: 'Ringgit ends week firmer against the US dollar', lang: 'en', media: EN, attachment: null },
        { id: 'f18-2', date: '2026-12-18', headline: 'Manufacturing approvals and investment pipeline', lang: 'en', media: EN2, attachment: null },
        { id: 'f18-3', date: '2026-12-18', headline: 'Pelaburan pusat data di selatan Johor', lang: 'ms', media: BM, attachment: null },
        { id: 'f18-4', date: '2026-12-18', headline: 'Year-end Bursa Malaysia trading activity', lang: 'en', media: EN, attachment: null },
        { id: 'f18-5', date: '2026-12-18', headline: 'Palm oil stocks and export outlook', lang: 'en', media: ZH, attachment: null },
      ],
      mmc_table: [
        row('2026-12-17', 'Penang ferry services: operations and passenger arrangements in focus', 'penang_port', 'Penang Port (Penang Ferry)', EN2, 'en', 'penang-ferry'),
        row('2026-12-17', 'Perkhidmatan feri Pulau Pinang: pengaturan penumpang', 'penang_port', 'Penang Port (Penang Ferry)', BM, 'ms', 'penang-ferry'),
        row('2026-12-18', 'Penang ferry passengers share views on service', 'penang_port', 'Penang Port', WEB, 'en', 'penang-ferry'),
        row('2026-12-17', 'PTP transhipment: carriers confirm revised regional service rotations', 'ptp', 'PTP', EN, 'en', 'ptp-transhipment'),
        row('2026-12-18', 'Northport container-yard upgrade progress', 'northport', 'Northport', EN2),
        row('2026-12-17', 'Malakoff fuel-cost recovery in independent power producer review', 'malakoff', 'Malakoff', EN, 'en', 'malakoff-fuel'),
        row('2026-12-18', 'Gas Malaysia industrial customers and natural-gas supply', 'gas_malaysia', 'Gas Malaysia', EN),
        row('2026-12-17', 'Alam Flora jadual kutipan sisa musim perayaan', 'alam_flora', 'Alam Flora', BM, 'ms'),
        row('2026-12-18', 'MMC Corp year-end group engagement with Johor stakeholders', 'mmc_corp', 'MMC', ZH, 'zh'),
        row('2026-12-18', 'Senai Airport City attracts data-centre and logistics tenants', 'sac', 'Senai Airport City', EN2),
      ],
      others_table: [
        row('2026-12-18', 'Bank Muamalat outlines digital banking and financing priorities', 'bank_muamalat', 'Bank Muamalat', EN, 'en', 'muamalat-digital'),
        row('2026-12-18', 'Bank Muamalat perkukuh saluran perbankan digital', 'bank_muamalat', 'Bank Muamalat', BM, 'ms', 'muamalat-digital'),
        row('2026-12-17', 'DRB-HICOM services segment noted in analyst coverage', 'drb_hicom', 'DRB-HICOM', EN),
        row('2026-12-17', 'Proton year-end deliveries and dealer activity', 'proton', 'Proton', EN2, 'en', 'proton-yearend'),
        row('2026-12-18', 'Proton model update covered by motoring press', 'proton', 'Proton', WEB),
        row('2026-12-18', 'Pos Malaysia festive parcel volumes', 'pos_malaysia', 'Pos Malaysia', EN2),
        row('2026-12-17', 'Boustead Plantations: estate operations and production outlook', 'boustead_plantations', 'Boustead Plantations', EN, 'en', 'bplant-outlook'),
        row('2026-12-18', 'Tradewinds Group plantation segment and weather conditions', 'tradewinds', 'Tradewinds', ZH, 'zh'),
        row('2026-12-18', 'BERNAS bekalan beras menjelang cuti sekolah', 'bernas', 'BERNAS', BM, 'ms', 'bernas-supply'),
        row('2026-12-17', 'Glenmarie industrial-park leasing activity', 'glenmarie', 'Glenmarie Properties', EN),
      ],
    },
  },
  ...PLACEHOLDERS,
]

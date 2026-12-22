// Company and sector taxonomy. MMC Group structure follows https://mmc.com.my
// (checked 18 Dec 2026: Ports & Logistics, Utilities, Engineering & Industrial
// Land Development, and Other Business — Senai Airport Terminal Services).
// MMC Group first (primary coverage), then
// Albukhary Group (secondary), then external entities referenced by reports.
// `confirmed: false` = group membership/mapping still to be confirmed with GSC.
// Editors can change all of this from Admin → Taxonomy without a redeploy.

export const SECTORS = [
  // MMC Group sectors (display order = editorial priority)
  { id: 'ports', name: 'Ports & Logistics', group: 'mmc' },
  { id: 'energy', name: 'Utilities (Power, Gas, Water & Waste)', group: 'mmc' },
  { id: 'engineering', name: 'Engineering & Infrastructure', group: 'mmc' },
  { id: 'aviation', name: 'Airports & Aviation', group: 'mmc' },
  { id: 'industrial', name: 'Industrial Land Development', group: 'mmc' },
  { id: 'mmc_group', name: 'MMC Corporate', group: 'mmc' },
  // Albukhary Group sectors
  { id: 'automotive', name: 'Automotive & Services', group: 'albukhary' },
  { id: 'agribusiness', name: 'Agribusiness & Food Security', group: 'albukhary' },
  { id: 'financial', name: 'Financial Services', group: 'albukhary' },
  { id: 'logistics_services', name: 'Postal, Logistics & Services', group: 'albukhary' },
  { id: 'property_ab', name: 'Property', group: 'albukhary' },
]

export const COMPANIES = [
  // ---- MMC Group (per mmc.com.my)
  { id: 'mmc_corp', name: 'MMC Corporation Berhad', group: 'mmc', sector: 'mmc_group', aliases: ['MMC', 'MMC Corp', 'MMC Corporation', 'MMC Group'] },
  // Ports & Logistics
  { id: 'mmc_ports', name: 'MMC Ports', group: 'mmc', sector: 'ports', aliases: ['MMC Ports Berhad', 'MMC Port Holdings'] },
  { id: 'ptp', name: 'Port of Tanjung Pelepas (PTP)', group: 'mmc', sector: 'ports', parent: 'mmc_ports', aliases: ['PTP', 'Tanjung Pelepas', 'Pelabuhan Tanjung Pelepas', 'Port of Tanjung Pelepas'] },
  { id: 'johor_port', name: 'Johor Port', group: 'mmc', sector: 'ports', parent: 'mmc_ports', aliases: ['Johor Port Berhad', 'Pelabuhan Johor', 'Pasir Gudang Port'] },
  { id: 'northport', name: 'Northport', group: 'mmc', sector: 'ports', parent: 'mmc_ports', aliases: ['Northport (Malaysia) Bhd', 'Northport Malaysia', 'Port Klang North Port'] },
  { id: 'penang_port', name: 'Penang Port', group: 'mmc', sector: 'ports', parent: 'mmc_ports', aliases: ['Penang Port Sdn Bhd', 'PPSB', 'Pelabuhan Pulau Pinang', 'Penang Ferry', 'Penang ferry'] },
  { id: 'tanjung_bruas', name: 'Tanjung Bruas Port', group: 'mmc', sector: 'ports', parent: 'mmc_ports', aliases: ['Pelabuhan Tanjung Bruas', 'TBP Melaka'] },
  { id: 'spt_services', name: 'SPT Services', group: 'mmc', sector: 'ports', parent: 'mmc_ports', aliases: [] },
  { id: 'yan_port', name: 'Yan Port STS (Andaman)', group: 'mmc', sector: 'ports', parent: 'mmc_ports', aliases: ['Yan Port', 'Andaman STS'] },
  { id: 'kontena', name: 'Kontena Nasional', group: 'mmc', sector: 'ports', parent: 'mmc_ports', aliases: ['Kontena Nasional Berhad', 'KNB'] },
  { id: 'ktmb_mmc_cargo', name: 'KTMB MMC Cargo', group: 'mmc', sector: 'ports', parent: 'mmc_ports', aliases: ['KTMB-MMC Cargo', 'KMC'] },
  { id: 'swettenham_pier', name: 'Swettenham Pier Cruise Terminal', group: 'mmc', sector: 'ports', parent: 'penang_port', aliases: ['Swettenham Pier', 'SPCT'] },
  { id: 'port_klang_cruise', name: 'Port Klang Cruise Terminal', group: 'mmc', sector: 'ports', parent: 'mmc_ports', aliases: ['Port Klang Cruise Centre'] },
  { id: 'langkawi_cruise', name: 'Langkawi Cruise Terminal', group: 'mmc', sector: 'ports', parent: 'mmc_ports', aliases: ['Langkawi International Cruise Terminal'] },
  { id: 'rsgt', name: 'Red Sea Gateway Terminal', group: 'mmc', sector: 'ports', parent: 'mmc_ports', aliases: ['RSGT', 'Jeddah Islamic Port'] },
  { id: 'rsgt_bd', name: 'RSGT Bangladesh', group: 'mmc', sector: 'ports', parent: 'rsgt', aliases: ['Red Sea Gateway Terminal Bangladesh'], confirmed: false },
  // Utilities
  { id: 'malakoff', name: 'Malakoff Corporation', group: 'mmc', sector: 'energy', aliases: ['Malakoff', 'Malakoff Corp', 'Tanjung Bin Power'] },
  { id: 'alam_flora', name: 'Alam Flora', group: 'mmc', sector: 'energy', parent: 'malakoff', aliases: ['Alam Flora Sdn Bhd'] },
  { id: 'gas_malaysia', name: 'Gas Malaysia', group: 'mmc', sector: 'energy', aliases: ['Gas Malaysia Berhad', 'GMB'] },
  { id: 'seaport_worldwide', name: 'Seaport Worldwide', group: 'mmc', sector: 'energy', aliases: [] },
  { id: 'air_berhad', name: 'AIR Berhad', group: 'mmc', sector: 'energy', aliases: ['Aliran Ihsan Resources', 'AIRB'] },
  // Engineering & Industrial Land Development
  { id: 'mmc_eng', name: 'MMC Engineering', group: 'mmc', sector: 'engineering', aliases: ['MMC Engineering Group', 'MMC Construction', 'MMCE'] },
  { id: 'mmc_og', name: 'MMC Oil & Gas Engineering', group: 'mmc', sector: 'engineering', parent: 'mmc_eng', aliases: ['MMC O&G', 'MMC Oil and Gas'] },
  { id: 'mmc_infra_padi', name: 'MMC Infra Padi', group: 'mmc', sector: 'engineering', aliases: [], confirmed: false },
  { id: 'mmc_gamuda', name: 'MMC Gamuda KVMRT', group: 'mmc', sector: 'engineering', aliases: ['MMC-Gamuda', 'MMC Gamuda', 'KVMRT', 'MRT Underground'] },
  { id: 'sac', name: 'Senai Airport City', group: 'mmc', sector: 'industrial', aliases: ['Senai Airport City Sdn Bhd'] },
  { id: 'tbip', name: 'Tanjung Bin Industrial Park', group: 'mmc', sector: 'industrial', aliases: ['TBIP'] },
  { id: 'northern_technocity', name: 'Northern Technocity', group: 'mmc', sector: 'industrial', aliases: ['Northern Techno City'] },
  { id: 'retro_highland', name: 'Retro Highland', group: 'mmc', sector: 'industrial', aliases: [], confirmed: false },
  { id: 'mmc_land', name: 'MMC Land', group: 'mmc', sector: 'industrial', aliases: ['MMC Properties'], confirmed: false },
  // Other business: Senai Airport Terminal Services
  { id: 'senai_airport', name: 'Senai International Airport', group: 'mmc', sector: 'aviation', aliases: ['Senai Airport', 'Lapangan Terbang Antarabangsa Senai', 'Senai Airport Terminal Services', 'SATSSB'] },
  { id: 'kertih_airport', name: 'Kertih Airport', group: 'mmc', sector: 'aviation', parent: 'senai_airport', aliases: ['Lapangan Terbang Kertih'] },

  // ---- Albukhary Group
  { id: 'drb_hicom', name: 'DRB-HICOM', group: 'albukhary', sector: 'automotive', aliases: ['DRB-HICOM Berhad', 'DRB HICOM', 'DRBHCOM'] },
  { id: 'proton', name: 'Proton', group: 'albukhary', sector: 'automotive', parent: 'drb_hicom', aliases: ['Proton Holdings', 'Proton Edar'] },
  { id: 'pos_malaysia', name: 'Pos Malaysia', group: 'albukhary', sector: 'logistics_services', parent: 'drb_hicom', aliases: ['Pos Malaysia Berhad'] },
  { id: 'pos_aviation', name: 'Pos Aviation', group: 'albukhary', sector: 'logistics_services', parent: 'drb_hicom', aliases: [] },
  { id: 'bank_muamalat', name: 'Bank Muamalat', group: 'albukhary', sector: 'financial', parent: 'drb_hicom', aliases: ['Bank Muamalat Malaysia', 'Bank Muamalat Malaysia Berhad', 'BMMB'] },
  { id: 'glenmarie', name: 'Glenmarie Properties', group: 'albukhary', sector: 'property_ab', parent: 'drb_hicom', aliases: [] },
  { id: 'tradewinds', name: 'Tradewinds Group', group: 'albukhary', sector: 'agribusiness', aliases: ['Tradewinds', 'Tradewinds Corporation', 'Tradewinds Plantation', 'Tradewinds (M) Berhad'] },
  { id: 'bernas', name: 'BERNAS', group: 'albukhary', sector: 'agribusiness', parent: 'tradewinds', aliases: ['Padiberas Nasional', 'Bernas'] },
  { id: 'boustead_plantations', name: 'Boustead Plantations', group: 'albukhary', sector: 'agribusiness', parent: 'tradewinds', aliases: ['Boustead Plantations Berhad', 'BPlant'], confirmed: false },

  // ---- External entities (referenced, never counted as Group coverage)
  { id: 'petronas', name: 'PETRONAS', group: 'external', sector: '', aliases: ['Petronas'] },
  { id: 'perodua', name: 'Perodua', group: 'external', sector: '', aliases: [] },
]

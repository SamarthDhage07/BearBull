-- 007_seed.sql
-- Idempotent master reference seed: 11 agent archetypes, 6 sectors, 10 Indian-market companies & stocks

INSERT IGNORE INTO agent_types (name, description) VALUES
    ('noise', 'NoiseTrader: Poisson arrival flow with random pricing around mid'),
    ('market_maker', 'MarketMaker: Avellaneda-Stoikov inventory-skew quoting'),
    ('momentum', 'MomentumTrader: Short-horizon directional trend following'),
    ('mean_reversion', 'MeanReversionTrader: Ornstein-Uhlenbeck mean reversion'),
    ('trend', 'TrendTrader: Long-horizon moving average crossover with scaling'),
    ('fundamental', 'FundamentalTrader: Trades toward hidden OU fundamental value'),
    ('liquidity', 'LiquidityTrader: Target volume TWAP execution scheduler'),
    ('arbitrageur', 'Arbitrageur: Temporary spread-crossing exploitation'),
    ('latency_sensitive', 'LatencySensitiveTrader: Adaptive quoting based on round-trip latency'),
    ('institutional', 'InstitutionalTrader: Percentage-of-Volume slicing with market impact'),
    ('adversarial', 'AdversarialTrader: Synthetic spoofing and quote-stuffing stress agent');

INSERT IGNORE INTO sectors (name) VALUES
    ('Exchange Index'),
    ('Technology'),
    ('Financials'),
    ('Energy & Infra'),
    ('Healthcare'),
    ('Consumer');

INSERT IGNORE INTO companies (name, sector_id, description, listed_on, is_listed)
SELECT 'BearBull Exchange Core', sector_id,
       'Primary simulated limit-order-book benchmark instrument driven by the matching engine.',
       '2024-01-01', 1
FROM sectors WHERE name = 'Exchange Index';

INSERT IGNORE INTO companies (name, sector_id, description, listed_on, is_listed)
SELECT 'Tata Nova Industries', sector_id,
       'Diversified Indian conglomerate spanning green energy, petrochemicals, and digital infrastructure.',
       '2020-04-15', 1
FROM sectors WHERE name = 'Energy & Infra';

INSERT IGNORE INTO companies (name, sector_id, description, listed_on, is_listed)
SELECT 'InfoSphere Systems Ltd', sector_id,
       'Enterprise cloud, AI engineering, and quantitative IT services exporter headquartered in Bengaluru.',
       '2019-07-01', 1
FROM sectors WHERE name = 'Technology';

INSERT IGNORE INTO companies (name, sector_id, description, listed_on, is_listed)
SELECT 'Deccan Reserve Bank', sector_id,
       'Leading private-sector retail and institutional banking group with pan-India digital payments.',
       '2018-03-12', 1
FROM sectors WHERE name = 'Financials';

INSERT IGNORE INTO companies (name, sector_id, description, listed_on, is_listed)
SELECT 'Bharat Wave Telecom', sector_id,
       '5G fiber network operator, enterprise cloud connectivity, and mobile services provider.',
       '2021-09-20', 1
FROM sectors WHERE name = 'Technology';

INSERT IGNORE INTO companies (name, sector_id, description, listed_on, is_listed)
SELECT 'Surya Pharma Sciences', sector_id,
       'Specialty generics, active pharmaceutical ingredients, and clinical R&D exporter.',
       '2019-11-05', 1
FROM sectors WHERE name = 'Healthcare';

INSERT IGNORE INTO companies (name, sector_id, description, listed_on, is_listed)
SELECT 'Indus Consumer Goods', sector_id,
       'Fast-moving consumer staples, packaged foods, and rural distribution powerhouse.',
       '2017-06-18', 1
FROM sectors WHERE name = 'Consumer';

INSERT IGNORE INTO companies (name, sector_id, description, listed_on, is_listed)
SELECT 'Indus Credit Corp', sector_id,
       'Corporate lending, wealth management, and treasury services institution in Mumbai.',
       '2020-01-10', 1
FROM sectors WHERE name = 'Financials';

INSERT IGNORE INTO companies (name, sector_id, description, listed_on, is_listed)
SELECT 'Navratna Infra & Engg', sector_id,
       'Heavy civil engineering, metro transit, and renewable grid construction leader.',
       '2018-08-24', 1
FROM sectors WHERE name = 'Energy & Infra';

INSERT IGNORE INTO companies (name, sector_id, description, listed_on, is_listed)
SELECT 'Sahyadri Biotech Ltd', sector_id,
       'Biologics manufacturing, diagnostics, and precision oncology therapeutics company.',
       '2022-02-14', 1
FROM sectors WHERE name = 'Healthcare';

-- One primary stock per seeded company
INSERT IGNORE INTO stocks (
    company_id, ticker, tick_size, lot_size, total_shares,
    current_price, prev_close, day_open, day_high, day_low, day_volume, price_source
)
SELECT c.company_id, 'BBX', 0.0100, 1, 10000000, 100.0000, 100.0000, 100.0000, 100.5000, 99.5000, 12500.0000, 'ENGINE'
FROM companies c WHERE c.name = 'BearBull Exchange Core';

INSERT IGNORE INTO stocks (
    company_id, ticker, tick_size, lot_size, total_shares,
    current_price, prev_close, day_open, day_high, day_low, day_volume, price_source
)
SELECT c.company_id, 'TATAIND', 0.0500, 1, 5000000, 2450.0000, 2435.0000, 2440.0000, 2468.0000, 2428.0000, 184200.0000, 'FEED'
FROM companies c WHERE c.name = 'Tata Nova Industries';

INSERT IGNORE INTO stocks (
    company_id, ticker, tick_size, lot_size, total_shares,
    current_price, prev_close, day_open, day_high, day_low, day_volume, price_source
)
SELECT c.company_id, 'INFOSYSX', 0.0500, 1, 4200000, 1620.0000, 1608.0000, 1612.0000, 1634.0000, 1601.0000, 215000.0000, 'FEED'
FROM companies c WHERE c.name = 'InfoSphere Systems Ltd';

INSERT IGNORE INTO stocks (
    company_id, ticker, tick_size, lot_size, total_shares,
    current_price, prev_close, day_open, day_high, day_low, day_volume, price_source
)
SELECT c.company_id, 'HDFCBK', 0.0500, 1, 7500000, 1710.0000, 1715.0000, 1714.0000, 1725.0000, 1698.0000, 310400.0000, 'FEED'
FROM companies c WHERE c.name = 'Deccan Reserve Bank';

INSERT IGNORE INTO stocks (
    company_id, ticker, tick_size, lot_size, total_shares,
    current_price, prev_close, day_open, day_high, day_low, day_volume, price_source
)
SELECT c.company_id, 'BHARTITEL', 0.0500, 1, 5600000, 1340.0000, 1322.0000, 1325.0000, 1348.0000, 1319.0000, 148900.0000, 'FEED'
FROM companies c WHERE c.name = 'Bharat Wave Telecom';

INSERT IGNORE INTO stocks (
    company_id, ticker, tick_size, lot_size, total_shares,
    current_price, prev_close, day_open, day_high, day_low, day_volume, price_source
)
SELECT c.company_id, 'SUNMED', 0.0500, 1, 2400000, 1890.0000, 1902.0000, 1900.0000, 1909.0000, 1882.0000, 92400.0000, 'FEED'
FROM companies c WHERE c.name = 'Surya Pharma Sciences';

INSERT IGNORE INTO stocks (
    company_id, ticker, tick_size, lot_size, total_shares,
    current_price, prev_close, day_open, day_high, day_low, day_volume, price_source
)
SELECT c.company_id, 'ITCDEV', 0.0500, 1, 12000000, 485.0000, 481.5000, 482.0000, 488.2000, 479.8000, 540200.0000, 'FEED'
FROM companies c WHERE c.name = 'Indus Consumer Goods';

INSERT IGNORE INTO stocks (
    company_id, ticker, tick_size, lot_size, total_shares,
    current_price, prev_close, day_open, day_high, day_low, day_volume, price_source
)
SELECT c.company_id, 'ICICIFIN', 0.0500, 1, 6900000, 1265.0000, 1258.0000, 1260.0000, 1272.0000, 1251.0000, 275300.0000, 'FEED'
FROM companies c WHERE c.name = 'Indus Credit Corp';

INSERT IGNORE INTO stocks (
    company_id, ticker, tick_size, lot_size, total_shares,
    current_price, prev_close, day_open, day_high, day_low, day_volume, price_source
)
SELECT c.company_id, 'LARSENENG', 0.0500, 1, 1400000, 3580.0000, 3550.0000, 3555.0000, 3598.0000, 3542.0000, 68400.0000, 'FEED'
FROM companies c WHERE c.name = 'Navratna Infra & Engg';

INSERT IGNORE INTO stocks (
    company_id, ticker, tick_size, lot_size, total_shares,
    current_price, prev_close, day_open, day_high, day_low, day_volume, price_source
)
SELECT c.company_id, 'DRREDDYLAB', 0.0500, 1, 1650000, 1290.0000, 1296.0000, 1295.0000, 1304.0000, 1283.0000, 79100.0000, 'FEED'
FROM companies c WHERE c.name = 'Sahyadri Biotech Ltd';

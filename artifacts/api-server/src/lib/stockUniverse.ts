export interface StockInfo {
  symbol: string;
  yahooSymbol: string;
  name: string;
  exchange: "NSE" | "BSE";
  sector: string;
}

export const NSE_UNIVERSE: StockInfo[] = [
  // IT
  { symbol: "TCS", yahooSymbol: "TCS.NS", name: "Tata Consultancy Services", exchange: "NSE", sector: "IT" },
  { symbol: "INFY", yahooSymbol: "INFY.NS", name: "Infosys", exchange: "NSE", sector: "IT" },
  { symbol: "WIPRO", yahooSymbol: "WIPRO.NS", name: "Wipro", exchange: "NSE", sector: "IT" },
  { symbol: "HCLTECH", yahooSymbol: "HCLTECH.NS", name: "HCL Technologies", exchange: "NSE", sector: "IT" },
  { symbol: "TECHM", yahooSymbol: "TECHM.NS", name: "Tech Mahindra", exchange: "NSE", sector: "IT" },
  { symbol: "LTIM", yahooSymbol: "LTIM.NS", name: "LTIMindtree", exchange: "NSE", sector: "IT" },
  { symbol: "MPHASIS", yahooSymbol: "MPHASIS.NS", name: "Mphasis", exchange: "NSE", sector: "IT" },
  { symbol: "PERSISTENT", yahooSymbol: "PERSISTENT.NS", name: "Persistent Systems", exchange: "NSE", sector: "IT" },
  // Banking & Finance
  { symbol: "HDFCBANK", yahooSymbol: "HDFCBANK.NS", name: "HDFC Bank", exchange: "NSE", sector: "Banking" },
  { symbol: "ICICIBANK", yahooSymbol: "ICICIBANK.NS", name: "ICICI Bank", exchange: "NSE", sector: "Banking" },
  { symbol: "SBIN", yahooSymbol: "SBIN.NS", name: "State Bank of India", exchange: "NSE", sector: "Banking" },
  { symbol: "AXISBANK", yahooSymbol: "AXISBANK.NS", name: "Axis Bank", exchange: "NSE", sector: "Banking" },
  { symbol: "KOTAKBANK", yahooSymbol: "KOTAKBANK.NS", name: "Kotak Mahindra Bank", exchange: "NSE", sector: "Banking" },
  { symbol: "INDUSINDBK", yahooSymbol: "INDUSINDBK.NS", name: "IndusInd Bank", exchange: "NSE", sector: "Banking" },
  { symbol: "BANDHANBNK", yahooSymbol: "BANDHANBNK.NS", name: "Bandhan Bank", exchange: "NSE", sector: "Banking" },
  { symbol: "BAJFINANCE", yahooSymbol: "BAJFINANCE.NS", name: "Bajaj Finance", exchange: "NSE", sector: "NBFC" },
  { symbol: "BAJAJFINSV", yahooSymbol: "BAJAJFINSV.NS", name: "Bajaj Finserv", exchange: "NSE", sector: "NBFC" },
  { symbol: "CHOLAFIN", yahooSymbol: "CHOLAFIN.NS", name: "Cholamandalam Finance", exchange: "NSE", sector: "NBFC" },
  // Energy & Oil
  { symbol: "RELIANCE", yahooSymbol: "RELIANCE.NS", name: "Reliance Industries", exchange: "NSE", sector: "Energy" },
  { symbol: "ONGC", yahooSymbol: "ONGC.NS", name: "Oil and Natural Gas Corp", exchange: "NSE", sector: "Energy" },
  { symbol: "IOC", yahooSymbol: "IOC.NS", name: "Indian Oil Corporation", exchange: "NSE", sector: "Energy" },
  { symbol: "BPCL", yahooSymbol: "BPCL.NS", name: "Bharat Petroleum", exchange: "NSE", sector: "Energy" },
  { symbol: "POWERGRID", yahooSymbol: "POWERGRID.NS", name: "Power Grid Corporation", exchange: "NSE", sector: "Power" },
  { symbol: "NTPC", yahooSymbol: "NTPC.NS", name: "NTPC", exchange: "NSE", sector: "Power" },
  { symbol: "ADANIPOWER", yahooSymbol: "ADANIPOWER.NS", name: "Adani Power", exchange: "NSE", sector: "Power" },
  { symbol: "ADANIGREEN", yahooSymbol: "ADANIGREEN.NS", name: "Adani Green Energy", exchange: "NSE", sector: "Power" },
  // FMCG
  { symbol: "HINDUNILVR", yahooSymbol: "HINDUNILVR.NS", name: "Hindustan Unilever", exchange: "NSE", sector: "FMCG" },
  { symbol: "ITC", yahooSymbol: "ITC.NS", name: "ITC Limited", exchange: "NSE", sector: "FMCG" },
  { symbol: "NESTLEIND", yahooSymbol: "NESTLEIND.NS", name: "Nestle India", exchange: "NSE", sector: "FMCG" },
  { symbol: "BRITANNIA", yahooSymbol: "BRITANNIA.NS", name: "Britannia Industries", exchange: "NSE", sector: "FMCG" },
  { symbol: "DABUR", yahooSymbol: "DABUR.NS", name: "Dabur India", exchange: "NSE", sector: "FMCG" },
  { symbol: "MARICO", yahooSymbol: "MARICO.NS", name: "Marico", exchange: "NSE", sector: "FMCG" },
  // Auto
  { symbol: "MARUTI", yahooSymbol: "MARUTI.NS", name: "Maruti Suzuki", exchange: "NSE", sector: "Auto" },
  { symbol: "TATAMOTORS", yahooSymbol: "TATAMOTORS.NS", name: "Tata Motors", exchange: "NSE", sector: "Auto" },
  { symbol: "M&M", yahooSymbol: "M&M.NS", name: "Mahindra & Mahindra", exchange: "NSE", sector: "Auto" },
  { symbol: "BAJAJ-AUTO", yahooSymbol: "BAJAJ-AUTO.NS", name: "Bajaj Auto", exchange: "NSE", sector: "Auto" },
  { symbol: "HEROMOTOCO", yahooSymbol: "HEROMOTOCO.NS", name: "Hero MotoCorp", exchange: "NSE", sector: "Auto" },
  { symbol: "EICHERMOT", yahooSymbol: "EICHERMOT.NS", name: "Eicher Motors", exchange: "NSE", sector: "Auto" },
  { symbol: "TVSMOTOR", yahooSymbol: "TVSMOTOR.NS", name: "TVS Motor", exchange: "NSE", sector: "Auto" },
  // Pharma
  { symbol: "SUNPHARMA", yahooSymbol: "SUNPHARMA.NS", name: "Sun Pharmaceutical", exchange: "NSE", sector: "Pharma" },
  { symbol: "DRREDDY", yahooSymbol: "DRREDDY.NS", name: "Dr. Reddy's Laboratories", exchange: "NSE", sector: "Pharma" },
  { symbol: "CIPLA", yahooSymbol: "CIPLA.NS", name: "Cipla", exchange: "NSE", sector: "Pharma" },
  { symbol: "DIVISLAB", yahooSymbol: "DIVISLAB.NS", name: "Divi's Laboratories", exchange: "NSE", sector: "Pharma" },
  { symbol: "APOLLOHOSP", yahooSymbol: "APOLLOHOSP.NS", name: "Apollo Hospitals", exchange: "NSE", sector: "Healthcare" },
  { symbol: "TORNTPHARM", yahooSymbol: "TORNTPHARM.NS", name: "Torrent Pharma", exchange: "NSE", sector: "Pharma" },
  // Metals & Mining
  { symbol: "TATASTEEL", yahooSymbol: "TATASTEEL.NS", name: "Tata Steel", exchange: "NSE", sector: "Metals" },
  { symbol: "JSWSTEEL", yahooSymbol: "JSWSTEEL.NS", name: "JSW Steel", exchange: "NSE", sector: "Metals" },
  { symbol: "HINDALCO", yahooSymbol: "HINDALCO.NS", name: "Hindalco Industries", exchange: "NSE", sector: "Metals" },
  { symbol: "VEDL", yahooSymbol: "VEDL.NS", name: "Vedanta", exchange: "NSE", sector: "Metals" },
  { symbol: "COALINDIA", yahooSymbol: "COALINDIA.NS", name: "Coal India", exchange: "NSE", sector: "Metals" },
  { symbol: "NMDC", yahooSymbol: "NMDC.NS", name: "NMDC", exchange: "NSE", sector: "Metals" },
  // Infra & Capital Goods
  { symbol: "LT", yahooSymbol: "LT.NS", name: "Larsen & Toubro", exchange: "NSE", sector: "Infrastructure" },
  { symbol: "ABB", yahooSymbol: "ABB.NS", name: "ABB India", exchange: "NSE", sector: "Capital Goods" },
  { symbol: "SIEMENS", yahooSymbol: "SIEMENS.NS", name: "Siemens India", exchange: "NSE", sector: "Capital Goods" },
  { symbol: "BEL", yahooSymbol: "BEL.NS", name: "Bharat Electronics", exchange: "NSE", sector: "Defence" },
  { symbol: "HAL", yahooSymbol: "HAL.NS", name: "Hindustan Aeronautics", exchange: "NSE", sector: "Defence" },
  // Cement
  { symbol: "ULTRACEMCO", yahooSymbol: "ULTRACEMCO.NS", name: "UltraTech Cement", exchange: "NSE", sector: "Cement" },
  { symbol: "SHREECEM", yahooSymbol: "SHREECEM.NS", name: "Shree Cement", exchange: "NSE", sector: "Cement" },
  { symbol: "AMBUJACEM", yahooSymbol: "AMBUJACEM.NS", name: "Ambuja Cements", exchange: "NSE", sector: "Cement" },
  { symbol: "ACC", yahooSymbol: "ACC.NS", name: "ACC Cements", exchange: "NSE", sector: "Cement" },
  // Telecom
  { symbol: "BHARTIARTL", yahooSymbol: "BHARTIARTL.NS", name: "Bharti Airtel", exchange: "NSE", sector: "Telecom" },
  { symbol: "IDEA", yahooSymbol: "IDEA.NS", name: "Vodafone Idea", exchange: "NSE", sector: "Telecom" },
  // Consumer Durables & Retail
  { symbol: "TITAN", yahooSymbol: "TITAN.NS", name: "Titan Company", exchange: "NSE", sector: "Consumer" },
  { symbol: "TATACONSUM", yahooSymbol: "TATACONSUM.NS", name: "Tata Consumer Products", exchange: "NSE", sector: "FMCG" },
  { symbol: "DMART", yahooSymbol: "DMART.NS", name: "Avenue Supermarts (D-Mart)", exchange: "NSE", sector: "Retail" },
  { symbol: "NYKAA", yahooSymbol: "NYKAA.NS", name: "Nykaa", exchange: "NSE", sector: "Retail" },
  { symbol: "ZOMATO", yahooSymbol: "ZOMATO.NS", name: "Zomato", exchange: "NSE", sector: "Consumer Tech" },
  { symbol: "PAYTM", yahooSymbol: "PAYTM.NS", name: "Paytm (One97 Communications)", exchange: "NSE", sector: "Fintech" },
  // Chemicals
  { symbol: "PIDILITIND", yahooSymbol: "PIDILITIND.NS", name: "Pidilite Industries", exchange: "NSE", sector: "Chemicals" },
  { symbol: "SRF", yahooSymbol: "SRF.NS", name: "SRF Limited", exchange: "NSE", sector: "Chemicals" },
  { symbol: "ATUL", yahooSymbol: "ATUL.NS", name: "Atul Limited", exchange: "NSE", sector: "Chemicals" },
  // Insurance
  { symbol: "SBILIFE", yahooSymbol: "SBILIFE.NS", name: "SBI Life Insurance", exchange: "NSE", sector: "Insurance" },
  { symbol: "HDFCLIFE", yahooSymbol: "HDFCLIFE.NS", name: "HDFC Life Insurance", exchange: "NSE", sector: "Insurance" },
  { symbol: "ICICIGI", yahooSymbol: "ICICIGI.NS", name: "ICICI Lombard GIC", exchange: "NSE", sector: "Insurance" },
  // Indices (for market overview)
  { symbol: "^NSEI", yahooSymbol: "^NSEI", name: "Nifty 50", exchange: "NSE", sector: "Index" },
  { symbol: "^BSESN", yahooSymbol: "^BSESN", name: "BSE Sensex", exchange: "BSE", sector: "Index" },
  { symbol: "^NSMIDCP", yahooSymbol: "^NSMIDCP", name: "Nifty Midcap 100", exchange: "NSE", sector: "Index" },
];

export const STOCK_UNIVERSE = NSE_UNIVERSE.filter(s => !s.symbol.startsWith("^"));
export const INDEX_UNIVERSE = NSE_UNIVERSE.filter(s => s.symbol.startsWith("^"));

export function getStockInfo(symbol: string): StockInfo | undefined {
  return STOCK_UNIVERSE.find(s => s.symbol === symbol || s.yahooSymbol === symbol);
}

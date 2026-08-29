// Vercel serverless function
// Fetches recent sale activity from Rolimons and returns only sales
// where the RAP moved by more than 20% (up or down).

const THRESHOLD_PERCENT = 20;

module.exports = async (req, res) => {
  try {
    const headers = {
      'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36',
      'Referer': 'https://www.rolimons.com/'
    };

    // Pull both the sale activity and deal activity feeds so we're
    // checking more than just the last 5 trades each poll — a >20% RAP
    // swing on a single trade is rare, so a bigger sample matters.
    const [saleRes, dealRes, itemRes] = await Promise.all([
      fetch('https://api.rolimons.com/market/v1/saleactivity', { headers }),
      fetch('https://api.rolimons.com/market/v1/dealactivity', { headers }),
      fetch('https://api.rolimons.com/items/v2/itemdetails', { headers })
    ]);

    if (!saleRes.ok) {
      throw new Error(`saleactivity upstream error: ${saleRes.status}`);
    }
    if (!itemRes.ok) {
      throw new Error(`itemdetails upstream error: ${itemRes.status}`);
    }

    const saleData = await saleRes.json();
    const dealData = dealRes.ok ? await dealRes.json() : { activities: [] };
    const itemData = await itemRes.json();

    const items = (itemData && itemData.items) || {};
    const activities = [
      ...((saleData && saleData.activities) || []),
      ...((dealData && dealData.activities) || [])
    ];

    // Each activity entry: [timestamp, item_id, value_a, value_b, sale_id]
    // value_a / value_b represent the RAP before/after the sale.
    const sales = activities
      .map((entry) => {
        const [timestamp, itemId, valueA, valueB, saleId] = entry;
        const item = items[String(itemId)];
        const name = item ? item[0] : `Item #${itemId}`;
        const acronym = item ? item[1] : null;

        const base = valueB || valueA;
        const changed = valueA;
        const percentChange = base ? ((changed - base) / base) * 100 : 0;

        return {
          saleId,
          itemId,
          name,
          acronym,
          timestamp,
          price: valueA,
          previousRap: valueB,
          percentChange
        };
      })
      .filter((sale) => Math.abs(sale.percentChange) > THRESHOLD_PERCENT)
      .sort((a, b) => b.timestamp - a.timestamp);

    res.setHeader('Cache-Control', 's-maxage=15, stale-while-revalidate=45');
    res.status(200).json({
      success: true,
      threshold: THRESHOLD_PERCENT,
      checked: activities.length,
      sales
    });
  } catch (err) {
    res.status(500).json({ success: false, error: err.message || 'Unknown error' });
  }
};

import express from 'express';
import path from 'path';
import { fileURLToPath } from 'url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const app = express();
const PORT = 3000;

app.use(express.static(__dirname));

const wikiCache = new Map();

function decodeHtmlEntities(str) {
  return str
    .replace(/&#160;|&nbsp;/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'");
}

function parseEventsFromHtml(html) {
  function extractSection(headingKeywords) {
    const keywordPattern = headingKeywords.join('|');
    const regex = new RegExp(
      `(<h2[^>]*>.*?(?:${keywordPattern}).*?<\\/h2>|<div class="mw-heading mw-heading2"><h2[^>]*>.*?(?:${keywordPattern}).*?<\\/h2>)([\\s\\S]*?)(?=<h2|<div class="mw-heading mw-heading2"|$)`,
      'i'
    );
    const match = html.match(regex);
    if (!match) return [];
    const sectionHtml = match[2];

    const liMatches = [...sectionHtml.matchAll(/<li[^>]*>([\s\S]*?)<\/li>/gi)];
    const items = [];
    for (const m of liMatches) {
      let t = m[1].replace(/<ul[\s\S]*?<\/ul>/gi, '').replace(/<ol[\s\S]*?<\/ol>/gi, '');
      t = t.replace(/<[^>]+>/g, ' ').replace(/\[\d+\]/g, '').replace(/\[[a-zA-Z가-힣\s]+\]/g, '');
      t = decodeHtmlEntities(t).replace(/\s+/g, ' ').trim();

      if (t.length < 6 || /^\d+월\s*$/.test(t) || /^\d+월\s*~\s*\d+월$/.test(t)) continue;

      let date = '';
      let text = t;
      const dateMatch = t.match(/^((?:\d+월(?:\s*\d+일)?|\d+월|\d+일|음력\s*\d+월(?:\s*\d+일)?))\s*(?:[-–—:]|\s)\s*(.+)$/);
      if (dateMatch) {
        date = dateMatch[1].trim();
        text = dateMatch[2].trim();
      }

      items.push({ date, text, fullText: t });
    }
    return items;
  }

  const rawEvents = extractSection(['사건', '정치', '사회']);
  const rawCulture = extractSection(['문화', '예술', '스포츠', '과학', '학술']);

  // Deduplicate and filter
  const events = [];
  const seenEvents = new Set();
  for (const item of rawEvents) {
    const key = item.text.slice(0, 30);
    if (!seenEvents.has(key)) {
      seenEvents.add(key);
      events.push(item);
    }
  }

  const culture = [];
  const seenCulture = new Set();
  for (const item of rawCulture) {
    const key = item.text.slice(0, 30);
    if (!seenCulture.has(key) && !seenEvents.has(key)) {
      seenCulture.add(key);
      culture.push(item);
    }
  }

  // Major milestone keywords to pick key highlights
  const highlightKeywords = [
    '대통령', '외환위기', 'IMF', '올림픽', '월드컵', '전쟁', '협정', '조약', '선거',
    '정부', '독립', '헌법', '광복', '분단', '유엔', 'UN', '정상회담', '남북', '발사',
    '개국', '개통', '붕괴', '참사', '혁명', '민주화', '출범', '가입', '체결', '노벨',
    '아카데미', '우주', '한국전쟁', '휴전', '사태'
  ];

  const highlights = [];
  const allItems = [...events.map(e => ({ ...e, type: 'event' })), ...culture.map(c => ({ ...c, type: 'culture' }))];

  for (const item of allItems) {
    const isMajor = highlightKeywords.some(kw => item.text.includes(kw));
    if (isMajor && highlights.length < 6) {
      highlights.push({
        date: item.date,
        text: item.text,
        type: item.type === 'event' ? '국내·외 사건' : '사회·문화'
      });
    }
  }

  // Fallback highlights if keywords didn't capture enough
  if (highlights.length < 3 && allItems.length > 0) {
    for (const item of allItems) {
      if (!highlights.some(h => h.text === item.text) && highlights.length < 4) {
        highlights.push({
          date: item.date,
          text: item.text,
          type: item.type === 'event' ? '국내·외 사건' : '사회·문화'
        });
      }
    }
  }

  return { events, culture, highlights };
}

// API endpoint for rich Wikipedia events of a specific year
app.get('/api/wiki-events/:year', async (req, res) => {
  const year = parseInt(req.params.year, 10);
  if (!year || isNaN(year) || year < 1800 || year > 2100) {
    return res.status(400).json({ error: '유효하지 않은 연도입니다.' });
  }

  if (wikiCache.has(year)) {
    return res.json(wikiCache.get(year));
  }

  try {
    const wikiPageUrl = `https://ko.wikipedia.org/wiki/${encodeURIComponent(year + '년')}`;
    const parseApiUrl = `https://ko.wikipedia.org/w/api.php?action=parse&page=${encodeURIComponent(year + '년')}&prop=text&format=json`;
    const summaryApiUrl = `https://ko.wikipedia.org/api/rest_v1/page/summary/${encodeURIComponent(year + '년')}`;

    const [parseRes, summaryRes] = await Promise.all([
      fetch(parseApiUrl, {
        headers: { 'User-Agent': 'MyFatherHistoryApp/1.0 (contact: darmaocean1250@gmail.com)' }
      }).catch(() => null),
      fetch(summaryApiUrl, {
        headers: { 'User-Agent': 'MyFatherHistoryApp/1.0 (contact: darmaocean1250@gmail.com)' }
      }).catch(() => null)
    ]);

    let summaryText = '';
    let thumbnail = null;

    if (summaryRes && summaryRes.ok) {
      const summaryData = await summaryRes.json();
      summaryText = summaryData.extract || '';
      thumbnail = summaryData.thumbnail?.source || null;
    }

    let events = [];
    let culture = [];
    let highlights = [];

    if (parseRes && parseRes.ok) {
      const parseData = await parseRes.json();
      const html = parseData.parse?.text?.['*'] || '';
      const parsed = parseEventsFromHtml(html);
      events = parsed.events;
      culture = parsed.culture;
      highlights = parsed.highlights;
    }

    const result = {
      year,
      summary: summaryText,
      thumbnail,
      pageUrl: wikiPageUrl,
      highlights,
      events,
      culture,
      totalCount: events.length + culture.length
    };

    wikiCache.set(year, result);
    return res.json(result);
  } catch (err) {
    console.error('위키백과 데이터 처리 중 오류:', err);
    return res.status(500).json({ error: '위키백과 데이터를 가져오는데 실패했습니다.' });
  }
});

app.get('*', (req, res) => {
  res.sendFile(path.join(__dirname, 'index.html'));
});

app.listen(PORT, '0.0.0.0', () => {
  console.log(`Server running on http://0.0.0.0:${PORT}`);
});

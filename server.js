import express from 'express';
import path from 'path';
import { fileURLToPath } from 'url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const app = express();
const PORT = 3000;

app.use(express.json());

// API: 위키백과 연도별 역사 및 사건 데이터 프록시 & 분석
app.get('/api/wiki-events/:year', async (req, res) => {
  const { year } = req.params;
  const pageTitle = `${year}년`;
  const pageUrl = `https://ko.wikipedia.org/wiki/${encodeURIComponent(pageTitle)}`;

  try {
    const summaryUrl = `https://ko.wikipedia.org/api/rest_v1/page/summary/${encodeURIComponent(pageTitle)}`;
    const parseUrl = `https://ko.wikipedia.org/w/api.php?action=parse&page=${encodeURIComponent(pageTitle)}&prop=text|sections&format=json`;

    const [summaryRes, parseRes] = await Promise.all([
      fetch(summaryUrl, { headers: { 'User-Agent': 'MyFatherHistoryApp/1.0' } }).then(r => r.ok ? r.json() : null).catch(() => null),
      fetch(parseUrl, { headers: { 'User-Agent': 'MyFatherHistoryApp/1.0' } }).then(r => r.ok ? r.json() : null).catch(() => null),
    ]);

    const summary = summaryRes?.extract || `${year}년의 주요 역사와 사건 기록입니다.`;
    const html = parseRes?.parse?.text?.['*'] || '';

    // HTML 태그 제거 및 <li> 항목 파싱
    const rawItems = [];
    const liRegex = /<li[^>]*>(.*?)<\/li>/gi;
    let match;
    while ((match = liRegex.exec(html)) !== null) {
      const cleanText = match[1]
        .replace(/<sup[^>]*>.*?<\/sup>/gi, '') // 각주 제거
        .replace(/<[^>]+>/g, '') // 태그 제거
        .replace(/&nbsp;/g, ' ')
        .replace(/&amp;/g, '&')
        .replace(/&lt;/g, '<')
        .replace(/&gt;/g, '>')
        .replace(/&quot;/g, '"')
        .replace(/&#039;/g, "'")
        .trim();

      if (cleanText.length > 8 && !cleanText.startsWith('^') && !cleanText.includes('틀:')) {
        rawItems.push(cleanText);
      }
    }

    const events = [];
    const culture = [];

    rawItems.forEach(item => {
      const dateMatch = item.match(/^((?:\d+월(?:\s*\d+일)?|\d+월|\d+일|\d+세기|\d+년대))\s*[-–—:\s]\s*(.+)$/);
      const entry = {
        date: dateMatch ? dateMatch[1] : '',
        text: dateMatch ? dateMatch[2] : item,
        fullText: item,
      };

      // 문화, 예술, 스포츠 등 분류 간단 휴리스틱
      if (item.includes('영화') || item.includes('음악') || item.includes('출시') || item.includes('개봉') || item.includes('올림픽') || item.includes('월드컵') || item.includes('방송') || item.includes('음반') || item.includes('드라마') || item.includes('가요')) {
        culture.push(entry);
      } else {
        events.push(entry);
      }
    });

    const highlights = (events.length > 0 ? events.slice(0, 4) : rawItems.slice(0, 4)).map(e => ({
      date: e.date || `${year}년`,
      text: e.text || e,
      type: '주요 사건'
    }));

    res.json({
      year: parseInt(year, 10),
      summary,
      pageUrl,
      highlights,
      events: events.slice(0, 40),
      culture: culture.slice(0, 30),
      totalCount: events.length + culture.length,
    });
  } catch (error) {
    console.error(`위키백과 데이터 수집 오류 (${year}):`, error);
    res.status(500).json({
      error: '위키백과 데이터 로드 실패',
      year: parseInt(year, 10),
      pageUrl,
      highlights: [],
      events: [],
      culture: [],
      totalCount: 0,
    });
  }
});

// 정적 파일 서빙
app.use(express.static(__dirname));

app.get('*', (req, res) => {
  res.sendFile(path.join(__dirname, 'index.html'));
});

app.listen(PORT, '0.0.0.0', () => {
  console.log(`Server running at http://0.0.0.0:${PORT}`);
});

/**
 * AI Feedback & Pronunciation Evaluator
 * Supports built-in smart evaluation (zero-config, always works)
 * AND optional Gemini / OpenAI API integration when the user supplies an API key.
 */
(function () {
  function normalize(str) {
    return (str || '')
      .toLowerCase()
      .replace(/[’']/g, "'")
      .replace(/[^a-z0-9'\s-]/g, ' ')
      .replace(/\s+/g, ' ')
      .trim();
  }

  function evaluateSingleLocal(item, userAnswer, promptIndex) {
    const raw = (userAnswer || '').trim();
    const norm = normalize(raw);
    const recommendedCasual =
      promptIndex === 1 && item.examples.casualAlt
        ? item.examples.casualAlt
        : item.examples.casual;
    const recommendedTextbook = item.examples.textbook;

    if (!raw) {
      return {
        id: item.id,
        status: 'retry',
        score: 0,
        userSentence: '(미작성)',
        recommendedCasual,
        recommendedTextbook,
        feedback: `아직 문장을 작성하지 않았어요. 오늘의 핵심 표현 "${item.expression}"(${item.meaning})을 넣어서 가볍게 한 문장 만들어 보세요! ${item.grammarNote}`,
        pronunciation: item.pronunciation
      };
    }

    const usedKeyword = (item.keywords || [item.expression.toLowerCase()]).some((kw) =>
      norm.includes(normalize(kw))
    );
    const usedKonglish = item.konglish
      ? item.konglish
          .split('/')
          .map((k) => normalize(k))
          .some((k) => k && norm.includes(k))
      : false;

    const wordCount = norm.split(' ').filter(Boolean).length;
    const hasEndingPunct = /[.!?]$/.test(raw);
    const startsUpper = /^[A-Z]/.test(raw);

    let score = 50;
    const feedbackParts = [];

    if (usedKeyword) {
      score += 35;
      feedbackParts.push(
        `핵심 표현 "${item.expression}"을 문맥에 맞게 잘 활용했어요!`
      );
    } else {
      score -= 10;
      feedbackParts.push(
        `이번 문장에서는 핵심 표현 "${item.expression}"이 보이지 않아요. 직역 대신 "${item.expression}"을 중심에 두고 말해보면 훨씬 원어민스러워집니다.`
      );
    }

    if (usedKonglish) {
      score -= 15;
      feedbackParts.push(
        `피해야 할 콩글리시("${item.konglish}")가 포함되어 있어요. 원어민 브이로그에서는 대신 "${item.expression}"을 쓰는 것이 훨씬 자연스럽습니다.`
      );
    }

    if (wordCount >= 4) {
      score += 10;
    } else {
      feedbackParts.push(
        '단어 몇 개만 나열하기보다 주어·동사가 갖춰진 짧은 문장으로 말하면 쉐도잉 효과가 훨씬 좋아요.'
      );
    }

    if (hasEndingPunct && startsUpper) {
      score += 5;
    } else if (!startsUpper || !hasEndingPunct) {
      feedbackParts.push('문장 첫 글자 대문자와 마침표/느낌표(.) 마무리도 챙겨보세요.');
    }

    score = Math.max(20, Math.min(100, score));
    const status = score >= 85 ? 'great' : score >= 60 ? 'good' : 'retry';

    feedbackParts.push(item.grammarNote);

    return {
      id: item.id,
      status,
      score,
      userSentence: raw,
      recommendedCasual,
      recommendedTextbook,
      feedback: feedbackParts.join(' '),
      pronunciation: item.pronunciation
    };
  }

  async function evaluateWithGemini(items, answers, promptIndex, apiKey) {
    const payload = items.map((item, idx) => ({
      id: item.id,
      expression: item.expression,
      meaning: item.meaning,
      konglishTrap: item.konglish,
      koreanPrompt: item.prompts[promptIndex] || item.prompts[0],
      userAnswer: answers[idx] || ''
    }));

    const systemPrompt = `너는 한국인 학습자를 돕는 원어민 영어 브이로그(Vloglish) 튜터야.
아래 5개 문항에 대해 JSON 배열로만 응답해. 각 원소는 다음 필드를 가져야 해:
- id (string)
- status ("great" | "good" | "retry")
- score (0~100 정수)
- recommendedCasual (자연스러운 원어민 구어체 문장 1개)
- recommendedTextbook (교재 핵심 예문 스타일 문장 1개)
- feedback (문법·어휘·뉘앙스 맞춤 피드백 한국어 2~3문장)
- hangulPron (연음을 반영한 한글 발음 표기)
- pronTip (원어민 연음 포인트 팁 한국어 1~2문장)
데이터: ${JSON.stringify(payload)}`;

    const url = `https://generativelanguage.googleapis.com/v1beta/models/gemini-2.0-flash:generateContent?key=${encodeURIComponent(
      apiKey
    )}`;
    const res = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        contents: [{ parts: [{ text: systemPrompt }] }],
        generationConfig: { responseMimeType: 'application/json' }
      })
    });
    if (!res.ok) throw new Error(`Gemini API error: ${res.status}`);
    const data = await res.json();
    const text = data.candidates?.[0]?.content?.parts?.[0]?.text;
    const parsed = JSON.parse(text);
    return items.map((item, idx) => {
      const r = parsed[idx] || {};
      return {
        id: item.id,
        status: r.status || 'good',
        score: Number(r.score) || 75,
        userSentence: (answers[idx] || '').trim() || '(미작성)',
        recommendedCasual: r.recommendedCasual || item.examples.casual,
        recommendedTextbook: r.recommendedTextbook || item.examples.textbook,
        feedback: r.feedback || item.grammarNote,
        pronunciation: {
          hangul: r.hangulPron || item.pronunciation.hangul,
          tip: r.pronTip || item.pronunciation.tip
        }
      };
    });
  }

  async function evaluateWithOpenAI(items, answers, promptIndex, apiKey) {
    const payload = items.map((item, idx) => ({
      id: item.id,
      expression: item.expression,
      meaning: item.meaning,
      konglishTrap: item.konglish,
      koreanPrompt: item.prompts[promptIndex] || item.prompts[0],
      userAnswer: answers[idx] || ''
    }));

    const res = await fetch('https://api.openai.com/v1/chat/completions', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${apiKey}`
      },
      body: JSON.stringify({
        model: 'gpt-4o-mini',
        response_format: { type: 'json_object' },
        messages: [
          {
            role: 'system',
            content:
              'You are a Vloglish English tutor for Korean learners. Return JSON with key "results" containing an array of 5 objects with keys: id, status ("great"|"good"|"retry"), score (0-100), recommendedCasual, recommendedTextbook, feedback (Korean), hangulPron, pronTip (Korean).'
          },
          { role: 'user', content: JSON.stringify(payload) }
        ]
      })
    });
    if (!res.ok) throw new Error(`OpenAI API error: ${res.status}`);
    const data = await res.json();
    const parsed = JSON.parse(data.choices[0].message.content);
    const arr = parsed.results || [];
    return items.map((item, idx) => {
      const r = arr[idx] || {};
      return {
        id: item.id,
        status: r.status || 'good',
        score: Number(r.score) || 75,
        userSentence: (answers[idx] || '').trim() || '(미작성)',
        recommendedCasual: r.recommendedCasual || item.examples.casual,
        recommendedTextbook: r.recommendedTextbook || item.examples.textbook,
        feedback: r.feedback || item.grammarNote,
        pronunciation: {
          hangul: r.hangulPron || item.pronunciation.hangul,
          tip: r.pronTip || item.pronunciation.tip
        }
      };
    });
  }

  async function evaluateQuiz(items, answers, promptIndex, aiConfig) {
    if (aiConfig?.provider === 'gemini' && aiConfig.apiKey) {
      try {
        const results = await evaluateWithGemini(items, answers, promptIndex, aiConfig.apiKey);
        return { mode: 'gemini', results };
      } catch (err) {
        console.warn('Gemini fallback to local evaluator:', err);
      }
    }
    if (aiConfig?.provider === 'openai' && aiConfig.apiKey) {
      try {
        const results = await evaluateWithOpenAI(items, answers, promptIndex, aiConfig.apiKey);
        return { mode: 'openai', results };
      } catch (err) {
        console.warn('OpenAI fallback to local evaluator:', err);
      }
    }

    const results = items.map((item, idx) =>
      evaluateSingleLocal(item, answers[idx], promptIndex)
    );
    return { mode: 'builtin', results };
  }

  window.VloglishEvaluator = {
    evaluateQuiz
  };
})();

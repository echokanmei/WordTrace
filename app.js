/**
 * 词迹 WordTrace - 主应用控制器
 * Read it. Meet it. Remember it.
 */
class WordTraceApp {
  constructor() {
    this.currentArticle = null;
    this.currentBubbleData = null;
    this.currentReviewList = [];
    this.currentReviewIndex = 0;
    this.isCardFlipped = false;
    this.readerBookFilter = 'all';
    this.allVocabCache = [];
    this.packsManifest = null;
  }

  async init() {
    if (window.lucide) window.lucide.createIcons();

    // 注册 PWA Service Worker (v2)
    if ('serviceWorker' in navigator) {
      navigator.serviceWorker.register('./sw.js').catch(err => {
        console.log('PWA ServiceWorker register failed: ', err);
      });
    }

    // 绑定划词监听 (放宽至支持 1~5 词的多词词组)
    const readerEl = document.getElementById('reading-body');
    if (readerEl) {
      readerEl.addEventListener('mouseup', (e) => this.handleTextSelection(e));
      readerEl.addEventListener('touchend', (e) => {
        setTimeout(() => this.handleTextSelection(e), 100);
      });
    }

    // 点击空白处关闭气泡
    document.addEventListener('mousedown', (e) => {
      const bubble = document.getElementById('lookup-bubble');
      if (bubble && !bubble.contains(e.target) && !e.target.closest('#reading-body')) {
        this.closeBubble();
      }
    });

    await this.loadArticles();
    await this.updateReviewBadge();

    const savedTheme = localStorage.getItem('wordtrace_theme') || 'default';
    this.setTheme(savedTheme);
  }

  // ==================== 标签页与主题 ====================
  switchTab(tabName) {
    document.querySelectorAll('.tab-pane').forEach(el => el.classList.add('hidden'));
    document.querySelectorAll('.nav-btn').forEach(el => {
      el.classList.remove('active', 'bg-blue-500/10', 'text-blue-600');
      el.classList.add('text-[var(--text-muted)]');
    });

    const activeNav = document.getElementById(`nav-${tabName}`);
    if (activeNav) {
      activeNav.classList.add('active', 'bg-blue-500/10', 'text-blue-600');
      activeNav.classList.remove('text-[var(--text-muted)]');
    }

    const activeTab = document.getElementById(`tab-${tabName}`);
    if (activeTab) activeTab.classList.remove('hidden');

    if (tabName === 'review') {
      this.populateReviewScopeFilter().then(() => this.initReviewSession());
    } else if (tabName === 'vocab') {
      this.loadVocabList();
    } else if (tabName === 'packs') {
      this.loadTextbookPacks();
    } else if (tabName === 'share') {
      this.populateShareOptions();
    }

    if (window.lucide) window.lucide.createIcons();
  }

  setTheme(theme) {
    document.body.className = `theme-${theme}`;
    localStorage.setItem('wordtrace_theme', theme);
  }

  // ==================== 1. 阅读器逻辑 ====================
  async populateReaderBookFilter(articles) {
    const select = document.getElementById('reader-book-filter');
    if (!select) return;
    const prevVal = this.readerBookFilter || select.value || 'all';

    const packsMap = new Map();
    let hasCustom = false;
    articles.forEach(a => {
      if (a.packId) {
        if (!packsMap.has(a.packId)) {
          packsMap.set(a.packId, a.packName || a.packId);
        }
      } else {
        hasCustom = true;
      }
    });

    select.innerHTML = '<option value="all">全部文章与课文</option>';
    packsMap.forEach((name, packId) => {
      const opt = document.createElement('option');
      opt.value = `pack:${packId}`;
      opt.textContent = `📚 ${name}`;
      select.appendChild(opt);
    });
    if (hasCustom) {
      const opt = document.createElement('option');
      opt.value = 'custom';
      opt.textContent = '✍️ 我的自建文章';
      select.appendChild(opt);
    }

    const exists = Array.from(select.options).some(o => o.value === prevVal);
    select.value = exists ? prevVal : 'all';
    this.readerBookFilter = select.value;
  }

  async onReaderFilterChange() {
    const select = document.getElementById('reader-book-filter');
    this.readerBookFilter = select ? select.value : 'all';
    await this.loadArticles(true);
  }

  async loadArticles(autoSelectFirst = false) {
    const allArticles = await window.wordTraceDB.getArticles();
    await this.populateReaderBookFilter(allArticles);

    let articles = allArticles;
    if (this.readerBookFilter.startsWith('pack:')) {
      const pid = this.readerBookFilter.slice(5);
      articles = allArticles
        .filter(a => a.packId === pid)
        .sort((a, b) => (a.unitOrder ?? 999) - (b.unitOrder ?? 999));
    } else if (this.readerBookFilter === 'custom') {
      articles = allArticles.filter(a => !a.packId);
    } else {
      // 全部视图：教材按单元正序，自建按时间倒序
      const customArts = allArticles.filter(a => !a.packId);
      const packArts = allArticles
        .filter(a => a.packId)
        .sort((a, b) => {
          if (a.packId !== b.packId) return a.packId.localeCompare(b.packId);
          return (a.unitOrder ?? 999) - (b.unitOrder ?? 999);
        });
      articles = [...customArts, ...packArts];
    }

    const listEl = document.getElementById('article-list');
    listEl.innerHTML = '';

    if (articles.length === 0) {
      listEl.innerHTML = `
        <div class="p-3 text-center text-xs text-[var(--text-muted)] border border-dashed border-[var(--border-color)] rounded-lg space-y-1.5">
          <div>暂无文章，可点击上方「新增」</div>
          <div>或前往 <button onclick="app.switchTab('packs')" class="text-blue-500 underline font-medium">教材库</button> 下载课本课文</div>
        </div>`;
      return;
    }

    articles.forEach((art) => {
      const item = document.createElement('div');
      item.className = `p-3 rounded-lg border text-xs cursor-pointer transition-all ${
        this.currentArticle && this.currentArticle.id === art.id
          ? 'border-blue-500 bg-blue-50/50 dark:bg-blue-950/30 font-semibold'
          : 'border-[var(--border-color)] hover:bg-[var(--bg-muted)]'
      }`;
      item.onclick = () => this.selectArticle(art.id);
      item.innerHTML = `
        <div class="flex items-center justify-between gap-1.5">
          <span class="truncate font-medium">${art.title}</span>
          <span class="text-[10px] text-[var(--text-muted)] shrink-0">${art.wordCount || 0}词</span>
        </div>
        <div class="flex items-center justify-between text-[10px] text-[var(--text-muted)] mt-1">
          <span>${art.packShortName ? `<span class="badge-textbook">${art.packShortName}教材</span>` : new Date(art.createdAt).toLocaleDateString()}</span>
        </div>
      `;
      listEl.appendChild(item);
    });

    const currentInList = this.currentArticle && articles.some(a => a.id === this.currentArticle.id);
    if ((!this.currentArticle || (autoSelectFirst && !currentInList)) && articles.length > 0) {
      this.selectArticle(articles[0].id);
    }
  }

  async selectArticle(id) {
    const article = await window.wordTraceDB.getArticle(id);
    if (!article) return;
    this.currentArticle = article;

    document.getElementById('reading-title').textContent = article.title;
    document.getElementById('meta-date').textContent = article.packName
      ? `📚 ${article.packName}`
      : '添加于: ' + new Date(article.createdAt).toLocaleDateString();
    document.getElementById('meta-words').textContent = `${article.wordCount || 0} 词`;
    const legendEl = document.getElementById('meta-legend');
    if (legendEl) {
      if (article.packId) legendEl.classList.remove('hidden');
      else legendEl.classList.add('hidden');
    }
    document.getElementById('reading-actions').classList.remove('hidden');

    await this.renderArticleWithHighlights();
    await this.updateUnitPickerControls();
    await this.loadArticles();
    if (window.lucide) window.lucide.createIcons();
  }

  async updateUnitPickerControls() {
    const topBtn = document.getElementById('btn-unit-word-picker');
    const topLabel = document.getElementById('btn-unit-word-picker-label');
    const footer = document.getElementById('unit-picker-footer');
    const footerDesc = document.getElementById('unit-picker-footer-desc');
    if (!topBtn || !footer) return;

    const pool = this.currentArticle && Array.isArray(this.currentArticle.textbookWords)
      ? this.currentArticle.textbookWords
      : [];

    if (!this.currentArticle || pool.length === 0) {
      topBtn.classList.add('hidden');
      footer.classList.add('hidden');
      return;
    }

    const existing = await window.wordTraceDB.getWordsByArticle(this.currentArticle.id);
    const existingSet = new Set(existing.map(w => w.word.toLowerCase().trim()));
    const addedCount = pool.filter(w => existingSet.has(w.word.toLowerCase().trim())).length;

    topBtn.classList.remove('hidden');
    topLabel.textContent = `选词背诵 (${addedCount}/${pool.length})`;
    footer.classList.remove('hidden');
    footerDesc.textContent = addedCount === pool.length
      ? `本单元全部 ${pool.length} 个课本生词均已加入单词本，可前往「复习」刷闪卡。`
      : `本单元共有 ${pool.length} 个课本生词（已加入 ${addedCount} 个），读完或跳过阅读均可勾选不认识的词加入复习。`;
  }

  async openUnitWordPicker() {
    if (!this.currentArticle || !Array.isArray(this.currentArticle.textbookWords) || this.currentArticle.textbookWords.length === 0) {
      alert('当前文章没有预置课本生词。');
      return;
    }

    const pool = this.currentArticle.textbookWords;
    const existing = await window.wordTraceDB.getWordsByArticle(this.currentArticle.id);
    const existingSet = new Set(existing.map(w => w.word.toLowerCase().trim()));

    document.getElementById('unit-picker-title').textContent = `勾选课本生词 · ${this.currentArticle.title}`;
    const listEl = document.getElementById('unit-picker-list');
    listEl.innerHTML = '';

    pool.forEach((w, idx) => {
      const isAdded = existingSet.has(w.word.toLowerCase().trim());
      const row = document.createElement('label');
      row.className = `flex items-start gap-2.5 p-2.5 rounded-xl border text-xs transition-colors ${
        isAdded
          ? 'border-emerald-200 dark:border-emerald-900/60 bg-emerald-50/40 dark:bg-emerald-950/20 opacity-80 cursor-default'
          : 'border-[var(--border-color)] hover:bg-[var(--bg-muted)]/60 cursor-pointer'
      }`;
      row.innerHTML = `
        <input type="checkbox" class="unit-word-checkbox mt-0.5 rounded" data-index="${idx}" ${isAdded ? 'checked disabled' : 'checked'} onchange="app.updateUnitPickerStats()">
        <div class="flex-1 min-w-0">
          <div class="flex items-center gap-1.5 flex-wrap">
            <span class="font-bold text-sm text-blue-600 dark:text-blue-400">${this.escapeHTML(w.word)}</span>
            ${w.phonetic ? `<span class="font-mono text-[11px] text-[var(--text-muted)]">${this.escapeHTML(w.phonetic)}</span>` : ''}
            ${isAdded ? `<span class="text-[10px] px-1.5 py-0.2 rounded-full bg-emerald-100 dark:bg-emerald-900/60 text-emerald-700 dark:text-emerald-300 font-semibold">已在词本</span>` : ''}
          </div>
          <div class="text-[11px] text-[var(--text-main)] mt-0.5 leading-snug">${this.escapeHTML(w.definition)}</div>
        </div>
      `;
      listEl.appendChild(row);
    });

    this.updateUnitPickerStats();
    document.getElementById('modal-unit-words').classList.add('open');
    if (window.lucide) window.lucide.createIcons();
  }

  closeUnitWordPicker() {
    document.getElementById('modal-unit-words').classList.remove('open');
  }

  toggleAllUnitWords(checked) {
    document.querySelectorAll('.unit-word-checkbox:not(:disabled)').forEach(cb => {
      cb.checked = checked;
    });
    this.updateUnitPickerStats();
  }

  updateUnitPickerStats() {
    const checkboxes = Array.from(document.querySelectorAll('.unit-word-checkbox'));
    const newChecked = checkboxes.filter(cb => !cb.disabled && cb.checked).length;
    const alreadyAdded = checkboxes.filter(cb => cb.disabled).length;
    const statsEl = document.getElementById('unit-picker-stats');
    const confirmBtn = document.getElementById('unit-picker-confirm-btn');
    if (statsEl) {
      statsEl.textContent = `本次新增 ${newChecked} 词（已加入 ${alreadyAdded} / ${checkboxes.length}）`;
    }
    if (confirmBtn) {
      confirmBtn.disabled = newChecked === 0;
      confirmBtn.classList.toggle('opacity-50', newChecked === 0);
      confirmBtn.innerHTML = newChecked > 0
        ? `<i data-lucide="check" class="w-3.5 h-3.5"></i> 将选中的 ${newChecked} 个词加入复习`
        : '本单元无可新增词';
      if (window.lucide) window.lucide.createIcons();
    }
  }

  async confirmUnitWordsToVocab() {
    if (!this.currentArticle) return;
    const pool = this.currentArticle.textbookWords || [];
    const selected = [];
    document.querySelectorAll('.unit-word-checkbox:not(:disabled):checked').forEach(cb => {
      const idx = Number(cb.getAttribute('data-index'));
      if (pool[idx]) selected.push(pool[idx]);
    });

    if (selected.length === 0) return;

    const { addedCount } = await window.wordTraceDB.addUnitTextbookWords(this.currentArticle, selected);
    this.allVocabCache = [];
    this.closeUnitWordPicker();
    await this.renderArticleWithHighlights();
    await this.updateUnitPickerControls();
    await this.updateReviewBadge();

    if (confirm(`✅ 已将 ${addedCount} 个本单元课本生词加入单词本与复习计划！\n\n是否现在就去复习本单元单词？`)) {
      this.switchTab('review');
      await this.populateReviewScopeFilter();
      const select = document.getElementById('review-scope-filter');
      if (select) select.value = `article:${this.currentArticle.id}`;
      await this.initReviewSession();
    }
  }

  escapeHTML(str) {
    return String(str)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  async renderArticleWithHighlights() {
    if (!this.currentArticle) return;
    const bodyEl = document.getElementById('reading-body');
    const words = await window.wordTraceDB.getWordsByArticle(this.currentArticle.id);
    
    let html = this.escapeHTML(this.currentArticle.content);

    // 按词长降序排列，且仅在非 HTML 标签文本段中安全替换，防止多词高亮破坏 DOM
    if (words.length > 0) {
      // 同词去重，自收词优先高亮
      const wordMap = new Map();
      words.forEach(w => {
        const key = w.word.toLowerCase();
        if (!wordMap.has(key) || !w.isTextbook) {
          wordMap.set(key, w);
        }
      });
      const sortedWords = Array.from(wordMap.values()).sort((a, b) => b.word.length - a.word.length);

      sortedWords.forEach(w => {
        const escaped = w.word.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
        const regex = new RegExp(`\\b(${escaped})\\b`, 'gi');
        const cls = w.isTextbook ? 'word-highlight word-highlight-textbook' : 'word-highlight';
        const safeWordAttr = this.escapeHTML(w.word);
        // 仅替换标签外部的纯文本片段
        html = html.split(/(<[^>]+>)/g).map(part => {
          if (part.startsWith('<')) return part;
          return part.replace(regex, `<span class="${cls}" data-word="${safeWordAttr}">$1</span>`);
        }).join('');
      });
    }

    bodyEl.innerHTML = html;

    bodyEl.querySelectorAll('.word-highlight').forEach(span => {
      span.onclick = async (e) => {
        e.stopPropagation();
        const clickedWord = span.getAttribute('data-word');
        const rect = span.getBoundingClientRect();
        await this.triggerLookup(clickedWord, span.innerText, rect, this.getSentenceAround(span));
      };
    });
  }

  getSentenceAround(node) {
    let p = node.closest('p') || node.parentElement;
    return p ? p.innerText.trim() : node.innerText;
  }

  // ==================== 划词与气泡查词 (放宽支持 1~5 词组) ====================
  async handleTextSelection(e) {
    const selection = window.getSelection();
    const selectedText = selection.toString().trim();

    // 放宽限制：允许划选 1 到 5 个词组成的短语
    const wordCount = selectedText.split(/\s+/).length;
    if (!selectedText || selectedText.length < 2 || wordCount > 5) {
      return;
    }

    // 过滤两端标点，保留内部合法字符
    const cleanWord = selectedText.replace(/^[^a-zA-Z]+|[^a-zA-Z]+$/g, '').trim();
    if (!cleanWord || !/^[a-zA-Z'-\s]+$/.test(cleanWord)) return;

    let contextSentence = '';
    if (selection.anchorNode) {
      const fullText = selection.anchorNode.textContent || '';
      const offset = selection.anchorOffset;
      const start = Math.max(fullText.lastIndexOf('.', offset), fullText.lastIndexOf('!', offset), fullText.lastIndexOf('?', offset), fullText.lastIndexOf('\n', offset)) + 1;
      let end = fullText.indexOf('.', offset);
      if (end === -1) end = fullText.length;
      else end += 1;

      contextSentence = fullText.substring(start, end).trim();
    }
    if (!contextSentence) contextSentence = `"...${selectedText}..."`;

    const range = selection.getRangeAt(0);
    const rect = range.getBoundingClientRect();
    await this.triggerLookup(cleanWord, selectedText, rect, contextSentence);
  }

  async triggerLookup(word, originalSelected, rect, contextSentence) {
    const bubble = document.getElementById('lookup-bubble');
    const wordEl = document.getElementById('bubble-word');
    const relEl = document.getElementById('bubble-relation');
    const phoneticEl = document.getElementById('bubble-phonetic');
    const defEl = document.getElementById('bubble-def');

    wordEl.textContent = word;
    relEl.classList.add('hidden');
    phoneticEl.textContent = '查询中...';
    defEl.textContent = '正在获取释义...';

    // 定位气泡
    const scrollX = window.scrollX || window.pageXOffset;
    const scrollY = window.scrollY || window.pageYOffset;
    bubble.style.left = `${rect.left + rect.width / 2 + scrollX}px`;
    bubble.style.top = `${rect.bottom + 8 + scrollY}px`;
    bubble.style.display = 'block';

    // 智能查询（支持词组与单词）
    const info = await window.dictEngine.lookup(word);
    wordEl.textContent = info.word;

    // 显示语法变位徽章 (如: struggled with -> struggle with 的过去式)
    if (info.relationTag) {
      relEl.textContent = info.relationTag;
      relEl.classList.remove('hidden');
    } else {
      relEl.classList.add('hidden');
    }

    phoneticEl.textContent = info.phonetic || (info.word.includes(' ') ? '（短语搭配）' : '/--/');
    
    // 富文本呈现：英英释义 + 中文释义 + 经典常用搭配
    defEl.innerHTML = `
      <div class="mb-1 text-[10px] text-blue-500 font-semibold flex items-center gap-1">
        <span>[${info.source}]</span>
      </div>
      ${info.formattedHTML}
    `;

    this.currentBubbleData = {
      word: info.word,
      originalSelected: originalSelected,
      relationTag: info.relationTag || '',
      phonetic: info.phonetic,
      definition: info.definition,
      enDef: info.enDef || '',
      collocations: info.collocations || [],
      contextSentence: contextSentence,
      articleId: this.currentArticle ? this.currentArticle.id : null,
      articleTitle: this.currentArticle ? this.currentArticle.title : '独立划词',
      packId: this.currentArticle ? (this.currentArticle.packId || null) : null,
      packShortName: this.currentArticle ? (this.currentArticle.packShortName || '') : '',
      isTextbook: false
    };

    if (window.lucide) window.lucide.createIcons();
  }

  closeBubble() {
    const bubble = document.getElementById('lookup-bubble');
    if (bubble) bubble.style.display = 'none';
    this.currentBubbleData = null;
  }

  speakBubbleWord() {
    if (this.currentBubbleData) {
      window.dictEngine.speak(this.currentBubbleData.word);
    }
  }

  async addBubbleWordToVocab() {
    if (!this.currentBubbleData) return;

    // 防止同一篇课文里重复添加完全相同的词条
    if (this.currentBubbleData.articleId) {
      const existing = await window.wordTraceDB.getWordsByArticle(this.currentBubbleData.articleId);
      const dup = existing.find(w => w.word.toLowerCase() === this.currentBubbleData.word.toLowerCase());
      if (dup) {
        const addBtn = document.getElementById('bubble-add-btn');
        addBtn.innerHTML = `<i data-lucide="check" class="w-3.5 h-3.5"></i> ${dup.isTextbook ? '已在本单元课本词中' : '已在本篇词本中'}`;
        if (window.lucide) window.lucide.createIcons();
        setTimeout(() => {
          this.closeBubble();
          addBtn.innerHTML = '<i data-lucide="plus-circle" class="w-3.5 h-3.5"></i> 收入生词本';
        }, 800);
        return;
      }
    }

    await window.wordTraceDB.addWord(this.currentBubbleData);
    
    const addBtn = document.getElementById('bubble-add-btn');
    addBtn.innerHTML = '<i data-lucide="check" class="w-3.5 h-3.5"></i> 已收录';
    addBtn.classList.replace('btn-primary', 'bg-emerald-600');
    if (window.lucide) window.lucide.createIcons();

    setTimeout(() => {
      this.closeBubble();
      addBtn.classList.replace('bg-emerald-600', 'btn-primary');
      addBtn.innerHTML = '<i data-lucide="plus-circle" class="w-3.5 h-3.5"></i> 收入生词本';
    }, 600);

    await this.renderArticleWithHighlights();
    await this.updateReviewBadge();
  }

  // ==================== 文章模态框 ====================
  openNewArticleModal() {
    document.getElementById('input-article-title').value = '';
    document.getElementById('input-article-content').value = '';
    document.getElementById('modal-article').classList.add('open');
  }

  closeNewArticleModal() {
    document.getElementById('modal-article').classList.remove('open');
  }

  readLocalTextFile(e) {
    const file = e.target.files[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = (event) => {
      document.getElementById('input-article-content').value = event.target.result;
      if (!document.getElementById('input-article-title').value) {
        document.getElementById('input-article-title').value = file.name.replace(/\.[^/.]+$/, '');
      }
    };
    reader.readAsText(file);
  }

  async saveNewArticle() {
    const title = document.getElementById('input-article-title').value.trim();
    const content = document.getElementById('input-article-content').value.trim();
    if (!content) {
      alert('请粘贴文章内容或选择文本文件！');
      return;
    }
    const newId = await window.wordTraceDB.saveArticle(title, content);
    this.closeNewArticleModal();
    await this.loadArticles();
    await this.selectArticle(newId);
  }

  async deleteCurrentArticle() {
    if (!this.currentArticle) return;
    if (confirm(`确定要删除文章《${this.currentArticle.title}》吗？（文章内的单词/短语仍会保留在单词本中）`)) {
      await window.wordTraceDB.deleteArticle(this.currentArticle.id);
      this.currentArticle = null;
      document.getElementById('reading-title').textContent = '请在左侧选择或新增文章';
      document.getElementById('reading-body').innerHTML = '<div class="text-center py-16 text-[var(--text-muted)]">文章已删除</div>';
      document.getElementById('reading-actions').classList.add('hidden');
      await this.loadArticles();
    }
  }

  // ==================== 2. 记忆复习卡片 (SM-2) ====================
  async updateReviewBadge() {
    const dueWords = await window.wordTraceDB.getDueWords();
    const badge = document.getElementById('review-badge');
    if (dueWords.length > 0) {
      badge.textContent = dueWords.length;
      badge.classList.remove('hidden');
    } else {
      badge.classList.add('hidden');
    }
  }

  async populateReviewScopeFilter() {
    const select = document.getElementById('review-scope-filter');
    if (!select) return;
    const prevVal = select.value || 'all';
    const articles = await window.wordTraceDB.getArticles();
    const packsMap = new Map();
    articles.forEach(a => {
      if (a.packId && !packsMap.has(a.packId)) {
        packsMap.set(a.packId, a.packName || a.packId);
      }
    });

    select.innerHTML = '<option value="all">全部待复习</option>';
    packsMap.forEach((name, packId) => {
      const opt = document.createElement('option');
      opt.value = `pack:${packId}`;
      opt.textContent = `📚 ${name}`;
      select.appendChild(opt);
    });
    const sortedPackArts = articles
      .filter(a => a.packId)
      .sort((a, b) => (a.unitOrder ?? 999) - (b.unitOrder ?? 999));
    sortedPackArts.forEach(a => {
      const opt = document.createElement('option');
      opt.value = `article:${a.id}`;
      opt.textContent = `　└ ${a.title}`;
      select.appendChild(opt);
    });
    if (articles.some(a => !a.packId)) {
      const opt = document.createElement('option');
      opt.value = 'custom';
      opt.textContent = '✍️ 我的自建文章';
      select.appendChild(opt);
    }

    const exists = Array.from(select.options).some(o => o.value === prevVal);
    select.value = exists ? prevVal : 'all';
  }

  async initReviewSession() {
    const allDue = await window.wordTraceDB.getDueWords();
    const scopeEl = document.getElementById('review-scope-filter');
    const scope = scopeEl ? scopeEl.value : 'all';

    if (scope.startsWith('pack:')) {
      const pid = scope.slice(5);
      this.currentReviewList = allDue.filter(w => w.packId === pid);
    } else if (scope.startsWith('article:')) {
      const aid = Number(scope.slice(8));
      this.currentReviewList = allDue.filter(w => w.articleId === aid);
    } else if (scope === 'custom') {
      this.currentReviewList = allDue.filter(w => !w.packId);
    } else {
      this.currentReviewList = allDue;
    }
    this.currentReviewIndex = 0;
    this.isCardFlipped = false;

    const counterEl = document.getElementById('due-count');
    counterEl.textContent = this.currentReviewList.length;

    const cardEl = document.getElementById('flashcard-card');
    const emptyEl = document.getElementById('review-empty');
    const buttonsEl = document.getElementById('review-buttons');

    if (this.currentReviewList.length === 0) {
      cardEl.parentElement.classList.add('hidden');
      buttonsEl.classList.add('hidden');
      emptyEl.classList.remove('hidden');
    } else {
      cardEl.parentElement.classList.remove('hidden');
      buttonsEl.classList.remove('hidden');
      emptyEl.classList.add('hidden');
      await this.showCurrentReviewCard();
    }
  }

  async showCurrentReviewCard() {
    const wordData = this.currentReviewList[this.currentReviewIndex];
    if (!wordData) return;

    this.isCardFlipped = false;
    document.getElementById('flashcard-card').classList.remove('flipped');

    // 智能更新补全 (如果老数据缺少富文本/英英释义/搭配，自动从最新词库重新载入补全)
    const needsEnDef = !wordData.enDef || wordData.enDef.trim() === '';
    const needsCol = !wordData.collocations || !Array.isArray(wordData.collocations) || wordData.collocations.length === 0;
    if (needsEnDef || needsCol) {
      const freshInfo = await window.dictEngine.lookup(wordData.word);
      if (freshInfo) {
        let updated = false;
        if (needsEnDef && freshInfo.enDef) {
          wordData.enDef = freshInfo.enDef;
          updated = true;
        }
        if (needsCol && freshInfo.collocations && freshInfo.collocations.length > 0) {
          wordData.collocations = freshInfo.collocations;
          updated = true;
        }
        if (!wordData.phonetic && freshInfo.phonetic) {
          wordData.phonetic = freshInfo.phonetic;
          updated = true;
        }
        if (!wordData.relationTag && freshInfo.relationTag) {
          wordData.relationTag = freshInfo.relationTag;
          updated = true;
        }
        if ((!wordData.definition || wordData.definition.includes('暂未收录')) && freshInfo.definition && !freshInfo.definition.includes('暂未收录')) {
          wordData.definition = freshInfo.definition;
          updated = true;
        }
        if (updated) {
          await window.wordTraceDB.updateWord(wordData);
        }
      }
    }

    // 正面
    document.getElementById('card-source').textContent = `📖 来自文章: 《${wordData.articleTitle || '无标题'}》`;
    document.getElementById('card-word').textContent = wordData.word;
    const tbBadge = document.getElementById('card-textbook-badge');
    if (tbBadge) {
      if (wordData.isTextbook) {
        tbBadge.textContent = wordData.packShortName ? `${wordData.packShortName}课本` : '课本';
        tbBadge.classList.remove('hidden');
      } else {
        tbBadge.classList.add('hidden');
      }
    }
    document.getElementById('card-phonetic').textContent = wordData.phonetic || (wordData.word.includes(' ') ? '（短语搭配）' : '');
    
    // 语法关系展示
    const relEl = document.getElementById('card-relation');
    if (wordData.relationTag) {
      relEl.textContent = wordData.relationTag;
      relEl.classList.remove('hidden');
    } else {
      relEl.classList.add('hidden');
    }

    // 语境原句高亮 (支持词组安全高亮)
    let context = wordData.contextSentence || '（无上下文句子）';
    const escaped = wordData.word.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const regex = new RegExp(`\\b(${escaped})\\b`, 'gi');
    context = context.replace(regex, `<span class="bg-amber-200 dark:bg-amber-800 font-bold px-1 rounded">$1</span>`);
    document.getElementById('card-context').innerHTML = `“${context}”`;

    // 背面：使用富文本渲染（英英释义 + 中文释义 + 经典搭配）
    document.getElementById('card-back-word').textContent = wordData.word;
    document.getElementById('card-added-time').textContent = `添加于: ${new Date(wordData.createdAt).toLocaleDateString()}`;
    
    const richHTML = window.dictEngine.renderRichCardHTML({
      phonetic: wordData.phonetic,
      zhDef: wordData.definition,
      enDef: wordData.enDef,
      collocations: wordData.collocations
    });
    document.getElementById('card-definition').innerHTML = richHTML;

    document.getElementById('due-count').textContent = `${this.currentReviewIndex + 1} / ${this.currentReviewList.length}`;
    if (window.lucide) window.lucide.createIcons();
  }

  flipCard() {
    this.isCardFlipped = !this.isCardFlipped;
    const card = document.getElementById('flashcard-card');
    if (this.isCardFlipped) {
      card.classList.add('flipped');
    } else {
      card.classList.remove('flipped');
    }
  }

  speakCurrentWord() {
    const wordData = this.currentReviewList[this.currentReviewIndex];
    if (wordData) {
      window.dictEngine.speak(wordData.word);
    }
  }

  async editCurrentCardDefinition() {
    const wordData = this.currentReviewList[this.currentReviewIndex];
    if (!wordData) return;
    const newDef = prompt(`修改【${wordData.word}】的中文释义：`, wordData.definition || '');
    if (newDef !== null && newDef.trim() !== '') {
      wordData.definition = newDef.trim();
      const richHTML = window.dictEngine.renderRichCardHTML({
        phonetic: wordData.phonetic,
        zhDef: wordData.definition,
        enDef: wordData.enDef,
        collocations: wordData.collocations
      });
      document.getElementById('card-definition').innerHTML = richHTML;
      const tx = window.wordTraceDB.db.transaction(['words'], 'readwrite');
      tx.objectStore('words').put(wordData);
    }
  }

  async gradeWord(grade) {
    const currentWord = this.currentReviewList[this.currentReviewIndex];
    if (!currentWord) return;

    const updatedSrs = window.srsEngine.calculate(currentWord.srs, grade);
    await window.wordTraceDB.updateSrs(currentWord.id, updatedSrs);

    this.currentReviewIndex += 1;
    if (this.currentReviewIndex < this.currentReviewList.length) {
      await this.showCurrentReviewCard();
    } else {
      await this.initReviewSession();
      await this.updateReviewBadge();
    }
  }

  // ==================== 3. 单词本 ====================
  async populateVocabBookFilter() {
    const select = document.getElementById('vocab-book-filter');
    if (!select) return;
    const prevVal = select.value || 'all';
    const articles = await window.wordTraceDB.getArticles();
    const packsMap = new Map();
    articles.forEach(a => {
      if (a.packId && !packsMap.has(a.packId)) {
        packsMap.set(a.packId, a.packName || a.packId);
      }
    });

    select.innerHTML = '<option value="all">全部来源</option>';
    packsMap.forEach((name, packId) => {
      const opt = document.createElement('option');
      opt.value = `pack:${packId}`;
      opt.textContent = `📚 ${name}`;
      select.appendChild(opt);
    });
    const sortedPackArts = articles
      .filter(a => a.packId)
      .sort((a, b) => (a.unitOrder ?? 999) - (b.unitOrder ?? 999));
    sortedPackArts.forEach(a => {
      const opt = document.createElement('option');
      opt.value = `article:${a.id}`;
      opt.textContent = `　└ ${a.title}`;
      select.appendChild(opt);
    });
    if (articles.some(a => !a.packId)) {
      const opt = document.createElement('option');
      opt.value = 'custom';
      opt.textContent = '✍️ 我的自建文章';
      select.appendChild(opt);
    }

    const exists = Array.from(select.options).some(o => o.value === prevVal);
    select.value = exists ? prevVal : 'all';
  }

  async loadVocabList() {
    await this.populateVocabBookFilter();
    const words = await window.wordTraceDB.getAllWords();
    // 仅对非教材旧数据且缺失释义的词条做轻量补全
    for (const w of words) {
      if (w.isTextbook) continue;
      const needsEn = !w.enDef || w.enDef.trim() === '';
      const needsCol = !w.collocations || !Array.isArray(w.collocations) || w.collocations.length === 0;
      if (needsEn || needsCol) {
        const info = await window.dictEngine.lookup(w.word);
        if (info) {
          let changed = false;
          if (needsEn && info.enDef) { w.enDef = info.enDef; changed = true; }
          if (needsCol && info.collocations && info.collocations.length > 0) { w.collocations = info.collocations; changed = true; }
          if (!w.phonetic && info.phonetic) { w.phonetic = info.phonetic; changed = true; }
          if (!w.relationTag && info.relationTag) { w.relationTag = info.relationTag; changed = true; }
          if ((!w.definition || w.definition.includes('暂未收录')) && info.definition && !info.definition.includes('暂未收录')) {
            w.definition = info.definition;
            changed = true;
          }
          if (changed) {
            window.wordTraceDB.updateWord(w).catch(() => {});
          }
        }
      }
    }
    this.allVocabCache = words;
    this.filterVocab();
  }

  filterVocab() {
    const query = (document.getElementById('vocab-search')?.value || '').toLowerCase().trim();
    const bookFilter = document.getElementById('vocab-book-filter')?.value || 'all';
    const typeFilter = document.getElementById('vocab-type-filter')?.value || 'all';

    const applyFilter = (words) => {
      const filtered = words.filter(w => {
        if (bookFilter.startsWith('pack:') && w.packId !== bookFilter.slice(5)) return false;
        if (bookFilter.startsWith('article:') && w.articleId !== Number(bookFilter.slice(8))) return false;
        if (bookFilter === 'custom' && w.packId) return false;

        if (typeFilter === 'textbook' && !w.isTextbook) return false;
        if (typeFilter === 'custom' && w.isTextbook) return false;

        if (!query) return true;
        return (
          w.word.toLowerCase().includes(query) ||
          (w.definition && w.definition.toLowerCase().includes(query)) ||
          (w.contextSentence && w.contextSentence.toLowerCase().includes(query))
        );
      });
      this.renderVocabGrid(filtered);
    };

    if (this.allVocabCache && this.allVocabCache.length > 0) {
      applyFilter(this.allVocabCache);
    } else {
      window.wordTraceDB.getAllWords().then(words => {
        this.allVocabCache = words;
        applyFilter(words);
      });
    }
  }

  renderVocabGrid(words) {
    const grid = document.getElementById('vocab-grid');
    const empty = document.getElementById('vocab-empty');
    document.getElementById('vocab-total-count').textContent = words.length;

    grid.innerHTML = '';
    if (words.length === 0) {
      empty.classList.remove('hidden');
      return;
    }
    empty.classList.add('hidden');

    words.forEach(w => {
      const card = document.createElement('div');
      card.className = 'bg-[var(--bg-surface)] p-4 rounded-xl border border-[var(--border-color)] shadow-sm space-y-2.5 flex flex-col justify-between';
      
      const richHTML = window.dictEngine.renderRichCardHTML({
        phonetic: w.phonetic,
        zhDef: w.definition,
        enDef: w.enDef,
        collocations: w.collocations
      });

      card.innerHTML = `
        <div class="space-y-1.5">
          <div class="flex items-center justify-between">
            <div class="flex items-center gap-1.5 flex-wrap">
              <span class="font-bold text-lg text-blue-600 dark:text-blue-400">${w.word}</span>
              ${w.isTextbook ? `<span class="badge-textbook" title="教材课本预置生词">${w.packShortName ? w.packShortName + '课本' : '课本'}</span>` : (w.packId ? `<span class="badge-custom" title="阅读课文时自己划词收录">自收</span>` : '')}
              ${w.relationTag ? `<span class="text-[10px] px-1.5 py-0.5 rounded bg-amber-100 dark:bg-amber-950/60 text-amber-700 dark:text-amber-300 font-medium">${w.relationTag}</span>` : ''}
              <span class="font-mono text-xs text-[var(--text-muted)]">${w.phonetic || ''}</span>
            </div>
            <button onclick="window.dictEngine.speak('${w.word.replace(/'/g, "\\'")}')" class="p-1 rounded text-[var(--text-muted)] hover:text-blue-500">
              <i data-lucide="volume-2" class="w-4 h-4"></i>
            </button>
          </div>
          <div class="text-xs text-[var(--text-main)] max-h-56 overflow-y-auto pr-1 leading-relaxed">
            ${richHTML}
          </div>
        </div>

        <div class="space-y-2 pt-2 border-t border-[var(--border-color)]">
          <div class="text-[11px] text-[var(--text-muted)] italic line-clamp-2 bg-[var(--bg-muted)] p-2 rounded-lg">
            “${w.contextSentence || '无上下文原句'}”
          </div>
          <div class="flex items-center justify-between text-[10px] text-[var(--text-muted)]">
            <span class="truncate max-w-[150px]">📖 ${w.articleTitle || '独立收录'}</span>
            <button onclick="app.deleteVocabWord(${w.id})" class="text-red-400 hover:text-red-600 p-1" title="删除生词">
              <i data-lucide="trash" class="w-3.5 h-3.5"></i>
            </button>
          </div>
        </div>
      `;
      grid.appendChild(card);
    });

    if (window.lucide) window.lucide.createIcons();
  }

  async deleteVocabWord(id) {
    if (confirm('确定要从生词本中移除该项吗？')) {
      await window.wordTraceDB.deleteWord(id);
      await this.loadVocabList();
      await this.updateReviewBadge();
      if (this.currentArticle) {
        await this.renderArticleWithHighlights();
      }
    }
  }

  // ==================== 4. 教材库 / 前置单词本 ====================
  async loadTextbookPacks() {
    const container = document.getElementById('packs-container');
    if (!container) return;

    try {
      if (!this.packsManifest) {
        const resp = await fetch('./packs/index.json');
        if (!resp.ok) throw new Error('无法加载教材目录清单');
        this.packsManifest = await resp.json();
      }
      const installedInfo = await window.wordTraceDB.getInstalledPacksInfo();
      this.renderTextbookPacks(this.packsManifest, installedInfo);
    } catch (err) {
      container.innerHTML = `
        <div class="p-6 text-center rounded-xl border border-red-200 bg-red-50/50 text-xs text-red-600">
          加载教材库失败：${err.message}（若本地直接双击打开 HTML，请通过本地服务器或 GitHub Pages 访问）
        </div>`;
    }
  }

  renderTextbookPacks(manifest, installedInfo) {
    const container = document.getElementById('packs-container');
    container.innerHTML = '';

    (manifest.grades || []).forEach(gradeGroup => {
      const section = document.createElement('div');
      section.className = 'space-y-3';

      const gradeHeader = `
        <div class="flex items-center gap-2">
          <span class="w-1.5 h-5 rounded-full bg-blue-500 inline-block"></span>
          <h3 class="font-bold text-base">${gradeGroup.label}</h3>
        </div>
      `;

      const cardsHTML = (gradeGroup.books || []).map(book => {
        const installed = installedInfo[book.packId];
        const isAvailable = book.status === 'available';

        if (!isAvailable) {
          return `
            <div class="bg-[var(--bg-surface)] p-5 rounded-2xl border border-dashed border-[var(--border-color)] opacity-75 flex flex-col justify-between gap-3">
              <div class="space-y-1.5">
                <div class="flex items-center justify-between gap-2">
                  <span class="font-bold text-sm text-[var(--text-muted)]">${book.name}</span>
                  <span class="text-[10px] px-2 py-0.5 rounded-full bg-[var(--bg-muted)] text-[var(--text-muted)] font-medium">预留书位 · 即将上线</span>
                </div>
                <p class="text-xs text-[var(--text-muted)]">${book.edition}</p>
                <p class="text-[11px] text-[var(--text-muted)]">${book.description || '后续更新后即可一键下载'}</p>
              </div>
              <button disabled class="btn btn-outline w-full text-xs py-2 opacity-50 cursor-not-allowed">
                暂未开放
              </button>
            </div>
          `;
        }

        if (installed) {
          const isLegacyInstall = installed.poolWordCount === 0;
          return `
            <div class="bg-[var(--bg-surface)] p-5 rounded-2xl border-2 border-emerald-500/40 shadow-sm flex flex-col justify-between gap-4">
              <div class="space-y-2">
                <div class="flex items-center justify-between gap-2">
                  <span class="font-bold text-base">${book.name}</span>
                  <span class="text-[11px] px-2 py-0.5 rounded-full bg-emerald-100 dark:bg-emerald-950/60 text-emerald-700 dark:text-emerald-300 font-semibold flex items-center gap-1">
                    <i data-lucide="check-circle-2" class="w-3 h-3"></i> 已下载到本机
                  </span>
                </div>
                <p class="text-xs text-[var(--text-muted)]">${book.edition}</p>
                <p class="text-xs text-[var(--text-main)] leading-relaxed">${book.description}</p>
                <div class="flex items-center gap-3 text-[11px] text-[var(--text-muted)] pt-1">
                  <span>📖 ${installed.articleCount} 篇单元课文</span>
                  <span>🔖 已选背 ${installed.wordCount} / ${installed.poolWordCount || book.wordCount} 词${installed.customWordCount > 0 ? `（含自收 ${installed.customWordCount}）` : ''}</span>
                </div>
                ${isLegacyInstall ? `
                  <div class="mt-2 p-2.5 rounded-lg bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-800 text-[11px] text-amber-800 dark:text-amber-300 space-y-1.5">
                    <div>发现新版教材包：支持「按单元勾选生词再加入复习」，且补全了全部 288 条课本原句。</div>
                    <button onclick="app.upgradeTextbookPack('${book.packId}', '${book.file}', '${book.name}')" class="btn bg-amber-500 hover:bg-amber-600 text-white text-[11px] py-1 px-2.5">
                      一键升级为按单元选词版
                    </button>
                  </div>
                ` : ''}
              </div>
              <div class="flex items-center gap-2">
                <button onclick="app.openPackInReader('${book.packId}')" class="btn btn-primary flex-1 text-xs py-2">
                  <i data-lucide="book-open" class="w-3.5 h-3.5"></i> 读课文 / 选词
                </button>
                <button onclick="app.openPackInReview('${book.packId}')" class="btn btn-outline flex-1 text-xs py-2 border-blue-500 text-blue-600 hover:bg-blue-50">
                  <i data-lucide="brain" class="w-3.5 h-3.5"></i> 背单词
                </button>
                <button onclick="app.removeTextbookPack('${book.packId}', '${book.name}')" title="从本机移除此教材" class="btn btn-outline text-xs py-2 px-2.5 text-red-500 hover:bg-red-50">
                  <i data-lucide="trash-2" class="w-3.5 h-3.5"></i>
                </button>
              </div>
            </div>
          `;
        }

        return `
          <div class="bg-[var(--bg-surface)] p-5 rounded-2xl border border-[var(--border-color)] shadow-sm flex flex-col justify-between gap-4">
            <div class="space-y-2">
              <div class="flex items-center justify-between gap-2">
                <span class="font-bold text-base">${book.name}</span>
                <span class="badge-textbook">可离线下载</span>
              </div>
              <p class="text-xs text-[var(--text-muted)]">${book.edition}</p>
              <p class="text-xs text-[var(--text-main)] leading-relaxed">${book.description}</p>
              <div class="flex items-center gap-3 text-[11px] text-[var(--text-muted)] pt-1">
                <span>📖 ${book.unitCount} 单元课文</span>
                <span>🔖 ${book.wordCount} 个课本生词</span>
              </div>
            </div>
            <button id="btn-download-${book.packId}" onclick="app.downloadTextbookPack('${book.packId}', '${book.file}')" class="btn btn-primary w-full text-xs py-2.5 shadow-sm">
              <i data-lucide="download-cloud" class="w-4 h-4"></i> 下载到本机（离线背词）
            </button>
          </div>
        `;
      }).join('');

      section.innerHTML = `${gradeHeader}<div class="grid grid-cols-1 md:grid-cols-2 gap-4">${cardsHTML}</div>`;
      container.appendChild(section);
    });

    if (window.lucide) window.lucide.createIcons();
  }

  async downloadTextbookPack(packId, filePath) {
    const btn = document.getElementById(`btn-download-${packId}`);
    if (btn) {
      btn.disabled = true;
      btn.innerHTML = '正在下载并写入本机词库...';
    }
    try {
      const resp = await fetch(filePath);
      if (!resp.ok) throw new Error('下载教材文件失败');
      const packData = await resp.json();
      const result = await window.wordTraceDB.importTextbookPack(packData);

      await this.loadArticles();
      await this.updateReviewBadge();
      await this.loadTextbookPacks();

      if (!result.alreadyInstalled) {
        alert(`✅ 下载成功！已离线存入本机：\n• ${result.importedUnits} 篇单元课文\n• ${result.poolWords} 个课本待选生词（不会一次性塞满复习红点）\n\n点击「读课文 / 选词」，进入任意单元即可阅读课文或直接勾选本单元生词加入复习！`);
      }
    } catch (err) {
      alert('下载教材失败：' + err.message);
      await this.loadTextbookPacks();
    }
  }

  async upgradeTextbookPack(packId, filePath, name) {
    if (!confirm(`将把《${name}》升级为新版（移除旧版自动塞入的 288 词，改为按单元勾选加入复习，并补全全部 288 条课本原句）。确定继续吗？`)) return;
    await window.wordTraceDB.removeTextbookPack(packId);
    if (this.currentArticle && this.currentArticle.packId === packId) {
      this.currentArticle = null;
    }
    this.allVocabCache = [];
    await this.downloadTextbookPack(packId, filePath);
  }

  async removeTextbookPack(packId, name) {
    if (!confirm(`确定要从本机移除《${name}》吗？\n（将删除该教材的单元课文及关联生词与复习记录）`)) return;
    await window.wordTraceDB.removeTextbookPack(packId);
    if (this.currentArticle && this.currentArticle.packId === packId) {
      this.currentArticle = null;
    }
    this.allVocabCache = [];
    await this.loadArticles();
    await this.updateReviewBadge();
    await this.loadTextbookPacks();
  }

  async openPackInReader(packId) {
    this.readerBookFilter = `pack:${packId}`;
    this.switchTab('reader');
    await this.loadArticles(true);
  }

  async openPackInReview(packId) {
    this.switchTab('review');
    await this.populateReviewScopeFilter();
    const select = document.getElementById('review-scope-filter');
    if (select) {
      select.value = `pack:${packId}`;
    }
    await this.initReviewSession();
  }

  // ==================== 5. 微信友好 .txt 导出与共读分享 ====================
  async populateShareOptions() {
    const articles = await window.wordTraceDB.getArticles();
    const select = document.getElementById('share-book-select');
    select.innerHTML = '<option value="">选择要分享的一本书/文章...</option>';
    articles.forEach(art => {
      const opt = document.createElement('option');
      opt.value = art.id;
      opt.textContent = `《${art.title}》 (${new Date(art.createdAt).toLocaleDateString()})`;
      select.appendChild(opt);
    });
  }

  downloadTxtFile(filename, textContent) {
    const blob = new Blob([textContent], { type: 'text/plain;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
  }

  async exportFullBackup() {
    const data = await window.wordTraceDB.exportAllData();
    const text = JSON.stringify(data, null, 2);
    const dateStr = new Date().toISOString().slice(0, 10);
    this.downloadTxtFile(`词迹WordTrace_全量备份_${dateStr}.txt`, text);
  }

  async exportCurrentBook() {
    if (!this.currentArticle) return;
    await this.exportBookById(this.currentArticle.id);
  }

  async exportSelectedBook() {
    const select = document.getElementById('share-book-select');
    const articleId = select.value;
    if (!articleId) {
      alert('请先选择一本书或文章！');
      return;
    }
    await this.exportBookById(articleId);
  }

  async exportBookById(articleId) {
    const data = await window.wordTraceDB.exportBookData(articleId);
    if (!data) return;
    const text = JSON.stringify(data, null, 2);
    const safeTitle = data.article.title.replace(/[\\/:*?"<>|]/g, '_');
    this.downloadTxtFile(`[词迹共读]_${safeTitle}.txt`, text);
  }

  handleFileImport(e) {
    const file = e.target.files[0];
    if (!file) return;

    const reader = new FileReader();
    reader.onload = async (event) => {
      try {
        const raw = event.target.result;
        const data = JSON.parse(raw);
        await this.processImportData(data);
      } catch (err) {
        alert('导入失败：文件损坏或并非词迹导出的 .txt 数据！\n' + err.message);
      }
    };
    reader.readAsText(file);
    e.target.value = '';
  }

  async handlePasteImport() {
    const text = document.getElementById('import-paste-text').value.trim();
    if (!text) {
      alert('请先粘贴代码文本！');
      return;
    }
    try {
      const data = JSON.parse(text);
      await this.processImportData(data);
      document.getElementById('import-paste-text').value = '';
    } catch (err) {
      alert('解析失败：请确保复制的是完整的词迹分享代码！\n' + err.message);
    }
  }

  async processImportData(data) {
    if (data.app !== 'WordTrace') {
      throw new Error('未识别到 WordTrace 应用暗号。');
    }

    if (data.exportType === 'full_backup') {
      if (confirm(`识别到【个人全量备份】：包含 ${data.articles?.length || 0} 篇文章，${data.words?.length || 0} 个词汇。\n是否导入合并到当前设备？`)) {
        await window.wordTraceDB.importData(data);
        alert('导入恢复成功！');
        window.location.reload();
      }
    } else if (data.exportType === 'book_share') {
      if (confirm(`识别到朋友分享的【共读书籍】：《${data.article?.title}》，包含 ${data.words?.length || 0} 个生词/短语。\n是否加入你的阅读库与单词本？`)) {
        await window.wordTraceDB.importData(data);
        alert('导入成功！已加入你的文章库，生词已重置为待复习状态。');
        window.location.reload();
      }
    }
  }
}

window.app = new WordTraceApp();
window.addEventListener('DOMContentLoaded', () => {
  window.app.init();
});

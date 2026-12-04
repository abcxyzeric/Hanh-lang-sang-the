(function () {
    'use strict';

    const SCRIPT_NAME = 'Script dọn nhãn chính văn tầng';
    const LOADED_FLAG = '__floor_body_tag_cleanup_script_loaded__';
    const GLOBAL_API_NAME = '__fixMessageTagBlocks__';
    // Chỉ sửa tại đây: tương thích tag <think> mới nhất, bảo đảm tách đúng vùng suy nghĩ và định vị phần trước <now_plot>.
    const THINKING_CLOSE_RE = /<\/\s*(?:thinking|think)\s*>/i;
    const THINKING_BLOCK_RE = /<\s*(?:thinking|think)\s*>[\s\S]*?<\/\s*(?:thinking|think)\s*>/gi;

    const NOW_PLOT_TAG_RE = /<\s*\/?\s*now_plot\s*>/gi;
    const NOW_PLOT_TAG_TEST_RE = /<\s*\/?\s*now_plot\s*>/i;
    const ACTION_BLOCK_RE = /<\s*action\s*>[\s\S]*?<\s*\/\s*action\s*>/gi;
    const ACTION_BLOCK_TEST_RE = /<\s*action\s*>[\s\S]*?<\s*\/\s*action\s*>/i;
    const INTERLEAVING_TAG_RE = /<\s*\/?\s*Interleaving\s*>/gi;
    const INTERLEAVING_TAG_TEST_RE = /<\s*\/?\s*Interleaving\s*>/i;
    const INTERLEAVING_CLOSE_RE = /<\s*\/\s*Interleaving\s*>/gi;
    const INTERLEAVING_CLOSE_TEST_RE = /<\s*\/\s*Interleaving\s*>/i;
    const SUMMARY_OPEN_RE = /<\s*summary\s*>/i;
    const UPDATE_OPEN_RE = /<\s*update\s*>/i;
    const BEAUTIFY_CARD_TAG_NAMES = [
        'pic',
        'DiceCombat',
        'DiceCheck',
        'Initiative',
        'EnemyOverview',
        'SummonOverview',
        'LootLog',
        'ExperienceLog',
        'QuestContract',
        'MerchantStore',
        'CombatSnapshot',
    ];

    const processingMessageIds = new Set();
    const listenerStops = [];

    function getRootWindow() {
        return window.parent || window;
    }

    function getStContext() {
        try {
            const topWindow = window.top;
            if (topWindow?.SillyTavern && typeof topWindow.SillyTavern.getContext === 'function') {
                return topWindow.SillyTavern.getContext();
            }
            if (topWindow?.context && Array.isArray(topWindow.context.chat)) {
                return topWindow.context;
            }
        } catch (_) {}
        return null;
    }

    function resolveContextChatTarget(messageId, wrapperRecord = null) {
        const context = getStContext();
        const chat = Array.isArray(context?.chat) ? context.chat : null;
        if (!chat || !chat.length) {
            return { context, chat, index: -1, record: null };
        }

        let index = -1;

        if (Number.isInteger(messageId) && messageId >= 0 && messageId < chat.length && chat[messageId]) {
            index = messageId;
        }

        if (index < 0) {
            index = chat.findIndex(item =>
                item?.message_id === messageId
                || item?.id === messageId
                || item?.extra?.message_id === messageId,
            );
        }

        if (index < 0) {
            try {
                const topDoc = window.top?.document;
                const messageElement = topDoc?.querySelector?.(`#chat .mes[mesid="${messageId}"]`);
                if (messageElement) {
                    const allMessageElements = Array.from(topDoc.querySelectorAll('#chat .mes'));
                    const domIndex = allMessageElements.indexOf(messageElement);
                    if (domIndex >= 0 && domIndex < chat.length) {
                        index = domIndex;
                    }
                }
            } catch (_) {}
        }

        if (index < 0 && wrapperRecord) {
            const wrapperText = getMessageText(wrapperRecord);
            index = chat.findIndex(item =>
                getMessageText(item) === wrapperText
                && (!wrapperRecord?.name || item?.name === wrapperRecord.name),
            );
        }

        return {
            context,
            chat,
            index,
            record: index >= 0 ? chat[index] : null,
        };
    }

    function findFirstMatch(text, regex) {
        const match = regex.exec(text);
        if (!match) return null;
        return {
            index: match.index,
            value: match[0],
        };
    }

    function findEarliestAnchorIndex(text) {
        const summaryMatch = findFirstMatch(text, new RegExp(SUMMARY_OPEN_RE.source, SUMMARY_OPEN_RE.flags));
        const updateMatch = findFirstMatch(text, new RegExp(UPDATE_OPEN_RE.source, UPDATE_OPEN_RE.flags));
        const indexes = [summaryMatch?.index, updateMatch?.index].filter(index => Number.isInteger(index));
        return indexes.length > 0 ? Math.min(...indexes) : -1;
    }

    function trimOuterWhitespace(text) {
        return String(text || '').replace(/^\s+|\s+$/g, '');
    }

    function trimLeadingBlankLines(text) {
        return String(text || '').replace(/^(?:[ \t]*\n)+/, '');
    }

    function trimTrailingBlankLines(text) {
        return String(text || '').replace(/(?:\n[ \t]*)+$/, '');
    }

    function collapseBlankLines(text) {
        return String(text || '').replace(/\n[ \t]*\n[ \t]*\n+/g, '\n\n');
    }

    function normalizeNewlines(text) {
        return String(text || '').replace(/\r\n?/g, '\n');
    }

    function previewText(text, limit = 160) {
        const value = normalizeNewlines(text);
        return value.length > limit ? `${value.slice(0, limit)}...` : value;
    }

    function hasCompleteNowPlotPair(text) {
        return /<\s*now_plot\s*>[\s\S]*<\s*\/\s*now_plot\s*>/i.test(String(text || ''));
    }

    function getCompleteNowPlotRanges(text) {
        const source = String(text || '');
        const tagRegex = /<\s*\/?\s*now_plot\s*>/gi;
        const stack = [];
        const ranges = [];
        let match;

        while ((match = tagRegex.exec(source)) !== null) {
            const isCloseTag = /^<\s*\//i.test(match[0]);
            if (!isCloseTag) {
                stack.push(match.index);
                continue;
            }

            const openIndex = stack.pop();
            if (!Number.isInteger(openIndex)) {
                continue;
            }

            ranges.push({
                start: openIndex,
                end: match.index + match[0].length,
            });
        }

        return ranges.sort((left, right) => left.start - right.start || left.end - right.end);
    }

    function getBeautifyCardRanges(text) {
        const source = String(text || '');
        const ranges = [];

        for (const tagName of BEAUTIFY_CARD_TAG_NAMES) {
            const tagRegex = new RegExp(`<\\s*${tagName}\\s*>([\\s\\S]*?)<\\s*\\/\\s*${tagName}\\s*>`, 'gi');
            let match;

            while ((match = tagRegex.exec(source)) !== null) {
                ranges.push({
                    tagName,
                    start: match.index,
                    end: match.index + match[0].length,
                });
            }
        }

        return ranges.sort((left, right) => left.start - right.start || right.end - left.end);
    }

    // thinking/think là vùng suy nghĩ; các thẻ làm đẹp lỡ sinh ra bên trong không được giữ lại.
    // Thẻ theo cặp bị xóa cùng nội dung; thẻ mở/đóng lẻ bị dọn sạch.
    function removeBeautifyCardsFromThinking(text) {
        return String(text || '').replace(
            /(<\s*(?:thinking|think)\s*>)([\s\S]*?)(<\s*\/\s*(?:thinking|think)\s*>)/gi,
            (match, openTag, inner, closeTag) => {
                let cleanedInner = inner;

                for (const tagName of BEAUTIFY_CARD_TAG_NAMES) {
                    const cardBlockRe = new RegExp(
                        `<\\s*${tagName}\\b[^>]*>[\\s\\S]*?<\\s*\\/\\s*${tagName}\\s*>`,
                        'gi',
                    );
                    const strayCardTagRe = new RegExp(
                        `<\\s*\\/?\\s*${tagName}\\b[^>]*>`,
                        'gi',
                    );

                    cleanedInner = cleanedInner
                        .replace(cardBlockRe, '\n')
                        .replace(strayCardTagRe, '');
                }

                if (cleanedInner === inner) {
                    return match;
                }
                return `${openTag}${collapseBlankLines(cleanedInner)}${closeTag}`;
            },
        );
    }

    // Giảm lặp cụm sáo ngữ hiếm gặp trong chính văn tiếng Việt nếu AI lỡ xuất lặp nhiều lần.
    const CLICHE_VARIANTS = [
        'đường cong khẽ nhếch',
        'nét biểu cảm',
        'cảm giác',
    ];

    function getRandomItem(items) {
        return items[Math.floor(Math.random() * items.length)];
    }

    function replaceClichesInNowPlot(text) {
        return String(text || '').replace(
            /(<\s*now_plot\s*>)([\s\S]*?)(<\s*\/\s*now_plot\s*>)/gi,
            (match, openTag, inner, closeTag) => {
                const replacedInner = inner.replace(
                    /\u7684\u5f27\u5ea6/g,
                    () => getRandomItem(CLICHE_VARIANTS),
                );
                return `${openTag}${replacedInner}${closeTag}`;
            },
        );
    }

    function tidyNowPlotInner(text) {
        return String(text || '').replace(
            /(<\s*now_plot\s*>)([\s\S]*?)(<\s*\/\s*now_plot\s*>)/gi,
            (match, openTag, inner, closeTag) => {
                const tidied = trimOuterWhitespace(collapseBlankLines(inner));
                return tidied
                    ? `${openTag}\n${tidied}\n${closeTag}`
                    : `${openTag}\n${closeTag}`;
            },
        );
    }

    // Khớp khối mã markdown theo cặp: ```[ngôn ngữ] ... ``` (gồm toàn bộ nội dung bên trong).
    const CODE_BLOCK_RE = /`{3,}[^\n]*\n?[\s\S]*?`{3,}/g;
    // Khớp dấu rào mã lẻ còn sót lại để dọn dự phòng.
    const LONE_FENCE_RE = /`{3,}[ \t]*[A-Za-z0-9_+#.\-]*/g;

    // Tách toàn bộ khối mã (```...``` cùng nội dung) nằm trong phạm vi now_plot
    // và nối xuống sau thẻ </now_plot> cuối cùng để tránh làm vỡ hiển thị làm đẹp chính văn.
    function evictNowPlotCodeFences(text) {
        const source = String(text || '');
        const ranges = getCompleteNowPlotRanges(source);
        if (ranges.length === 0) {
            return source;
        }

        const evicted = [];
        const removalSpans = [];
        for (const range of ranges) {
            const inner = source.slice(range.start, range.end);
            let match;
            CODE_BLOCK_RE.lastIndex = 0;
            while ((match = CODE_BLOCK_RE.exec(inner)) !== null) {
                const absStart = range.start + match.index;
                evicted.push(trimOuterWhitespace(match[0]));
                removalSpans.push({ start: absStart, end: absStart + match[0].length });
            }
        }

        let result = source;
        if (removalSpans.length > 0) {
            removalSpans.sort((left, right) => right.start - left.start);
            for (const span of removalSpans) {
                result = result.slice(0, span.start) + result.slice(span.end);
            }
        }

        const loneEvicted = [];
        const loneSpans = [];
        const rangesAfter = getCompleteNowPlotRanges(result);
        for (const range of rangesAfter) {
            const inner = result.slice(range.start, range.end);
            let match;
            LONE_FENCE_RE.lastIndex = 0;
            while ((match = LONE_FENCE_RE.exec(inner)) !== null) {
                const absStart = range.start + match.index;
                loneEvicted.push(match[0]);
                loneSpans.push({ start: absStart, end: absStart + match[0].length });
            }
        }
        if (loneSpans.length > 0) {
            loneSpans.sort((left, right) => right.start - left.start);
            for (const span of loneSpans) {
                result = result.slice(0, span.start) + result.slice(span.end);
            }
        }

        const allEvicted = [...evicted, ...loneEvicted];
        if (allEvicted.length === 0) {
            return source;
        }

        const closeRe = /<\s*\/\s*now_plot\s*>/gi;
        let lastCloseEnd = -1;
        let closeMatch;
        while ((closeMatch = closeRe.exec(result)) !== null) {
            lastCloseEnd = closeMatch.index + closeMatch[0].length;
        }
        if (lastCloseEnd < 0) {
            return result;
        }

        const evictedText = '\n\n' + allEvicted.join('\n\n');
        return result.slice(0, lastCloseEnd) + evictedText + result.slice(lastCloseEnd);
    }

    function isRangeWrappedByNowPlot(targetRange, nowPlotRanges) {
        return nowPlotRanges.some(range => targetRange.start >= range.start && targetRange.end <= range.end);
    }

    function hasBeautifyCardOutsideNowPlot(text) {
        const nowPlotRanges = getCompleteNowPlotRanges(text);
        if (nowPlotRanges.length === 0) {
            return false;
        }

        const cardRanges = getBeautifyCardRanges(text);
        if (cardRanges.length === 0) {
            return false;
        }

        return cardRanges.some(range => !isRangeWrappedByNowPlot(range, nowPlotRanges));
    }

    function extractActionBlocks(text) {
        const blocks = [];
        const cleaned = String(text || '').replace(ACTION_BLOCK_RE, (block) => {
            const trimmedBlock = trimOuterWhitespace(block);
            if (trimmedBlock) {
                blocks.push(trimmedBlock);
            }
            return '\n';
        });

        return {
            text: cleaned,
            blocks,
        };
    }

    function hasRelevantTag(text) {
        return THINKING_CLOSE_RE.test(text)
            || NOW_PLOT_TAG_TEST_RE.test(text)
            || ACTION_BLOCK_TEST_RE.test(text)
            || INTERLEAVING_TAG_TEST_RE.test(text)
            || SUMMARY_OPEN_RE.test(text)
            || UPDATE_OPEN_RE.test(text);
    }

    function normalizeTagBlocks(message) {
        const original = normalizeNewlines(message);
        // Dọn trước các thẻ làm đẹp sinh nhầm trong vùng suy nghĩ, sau đó xử lý nhãn chính văn và rào mã.
        const thinkingCleaned = removeBeautifyCardsFromThinking(original);
        let deFenced = evictNowPlotCodeFences(thinkingCleaned);
        deFenced = replaceClichesInNowPlot(deFenced);
        if (!hasRelevantTag(deFenced)) {
            return {
                changed: deFenced !== original,
                skipped: deFenced === original,
                reason: deFenced !== original ? 'evicted_code_fences' : 'no_relevant_tags',
                message: deFenced,
            };
        }

        const thinkingMatch = findFirstMatch(deFenced, new RegExp(THINKING_CLOSE_RE.source, THINKING_CLOSE_RE.flags));
        const startsWithNowPlot = /^\s*<\s*now_plot\s*>/i.test(deFenced);
        if (!thinkingMatch && !startsWithNowPlot) {
            return {
                changed: deFenced !== original,
                skipped: deFenced === original,
                reason: deFenced !== original ? 'evicted_code_fences' : 'missing_thinking_close',
                message: deFenced,
            };
        }

        const thinkingEnd = thinkingMatch ? (thinkingMatch.index + thinkingMatch.value.length) : 0;
        const prefix = thinkingMatch
            ? trimTrailingBlankLines(deFenced.slice(0, thinkingEnd))
            : '';
        const tail = thinkingMatch ? deFenced.slice(thinkingEnd) : deFenced;
        // Bóc toàn bộ khối <thinking>...</thinking> còn sót lại trong tail (trường hợp xuất xen kẽ).
        const tailCleaned = tail.replace(THINKING_BLOCK_RE, '');
        const keepInterleaving = INTERLEAVING_CLOSE_TEST_RE.test(tailCleaned);
        const tailWithoutInterleaving = tailCleaned.replace(INTERLEAVING_TAG_RE, '');
        const anchorIndex = findEarliestAnchorIndex(tailWithoutInterleaving);

        const middleRaw = anchorIndex >= 0
            ? tailWithoutInterleaving.slice(0, anchorIndex)
            : tailWithoutInterleaving;
        const suffixRaw = anchorIndex >= 0
            ? tailWithoutInterleaving.slice(anchorIndex)
            : '';
        const middleActionExtract = extractActionBlocks(middleRaw);
        const suffixActionExtract = extractActionBlocks(suffixRaw);
        const middleWithoutAction = middleActionExtract.text;
        const suffixWithoutAction = suffixActionExtract.text;
        const actionBlocks = [
            ...middleActionExtract.blocks,
            ...suffixActionExtract.blocks,
        ];

        const hasNowPlotPair = hasCompleteNowPlotPair(middleWithoutAction);

        // Giữ nguyên logic tại đây: dùng hasBeautifyCardOutsideNowPlot để phát hiện card nằm trước <now_plot>.
        const shouldRewrapNowPlot = hasNowPlotPair && hasBeautifyCardOutsideNowPlot(middleWithoutAction);

        // Giữ logic lõi: khi phát hiện card ngoài, bóc tag cũ ở đầu/cuối rồi để `normalized += <now_plot>` và `</now_plot>` bọc lại thống nhất bên dưới.
        const cleanedMiddle = hasNowPlotPair && !shouldRewrapNowPlot
            ? tidyNowPlotInner(trimOuterWhitespace(collapseBlankLines(middleWithoutAction)))
            : trimOuterWhitespace(collapseBlankLines(middleWithoutAction.replace(NOW_PLOT_TAG_RE, '')));
        const cleanedSuffix = trimLeadingBlankLines(collapseBlankLines(suffixWithoutAction.replace(NOW_PLOT_TAG_RE, '')));

        let normalized = prefix ? `${prefix}\n\n` : '';
        if (hasNowPlotPair && !shouldRewrapNowPlot) {
            normalized += cleanedMiddle;
        } else {
            normalized += `<now_plot>\n`;
            if (cleanedMiddle) {
                normalized += `${cleanedMiddle}\n`;
            }
            // Tuyệt đối không động vào xử lý tag cuối; giữ nguyên logic gốc.
            normalized += `</now_plot>`;
        }

        if (actionBlocks.length > 0) {
            normalized += `\n${actionBlocks.join('\n')}`;
        }

        if (keepInterleaving) {
            normalized += `\n</Interleaving>`;
        }

        if (cleanedSuffix) {
            normalized += `\n\n${cleanedSuffix}`;
        }

        // Khi card ngoài kích hoạt bọc lại, chính văn trước đó nằm ngoài thẻ cũng đi vào now_plot; quét lại một lần nữa.
        normalized = replaceClichesInNowPlot(normalized);
        normalized = trimTrailingBlankLines(normalized);

        return {
            changed: normalized !== original,
            skipped: false,
            reason: normalized !== original
                ? (shouldRewrapNowPlot ? 'rewrapped_for_beautify_cards' : 'normalized')
                : 'already_normalized',
            message: normalized,
        };
    }

    function getMessageRecord(messageId) {
        const context = getStContext();
        const chat = Array.isArray(context?.chat) ? context.chat : null;
        return (Array.isArray(chat) ? chat[messageId] : null)
            ?? getChatMessages(messageId, { include_swipes: true })[0]
            ?? getChatMessages(messageId)[0]
            ?? null;
    }

    function getMessageText(chatMessage) {
        if (!chatMessage) return '';
        if (typeof chatMessage.mes === 'string' && chatMessage.mes) return chatMessage.mes;
        if (Array.isArray(chatMessage.swipes)) {
            const swipeId = Math.max(0, Number(chatMessage.swipe_id ?? 0) || 0);
            const swipeText = chatMessage.swipes[swipeId];
            if (typeof swipeText === 'string') return swipeText;
        }
        if (typeof chatMessage.message === 'string') return chatMessage.message;
        return '';
    }

    function applyMessageText(chatMessage, normalizedMessage) {
        if (!chatMessage || typeof chatMessage !== 'object') return false;

        chatMessage.mes = normalizedMessage;
        if (Object.prototype.hasOwnProperty.call(chatMessage, 'message') || typeof chatMessage.message === 'string' || !Object.prototype.hasOwnProperty.call(chatMessage, 'mes')) {
            chatMessage.message = normalizedMessage;
        }

        if (Array.isArray(chatMessage.swipes)) {
            const swipeId = Math.max(0, Number(chatMessage.swipe_id ?? 0) || 0);
            if (swipeId < chatMessage.swipes.length) {
                chatMessage.swipes[swipeId] = normalizedMessage;
            }
        }

        return true;
    }

    async function rewriteMessage(messageId, chatMessage, normalizedMessage, options = {}) {
        const {
            notify = false,
            persist = true,
            reload = true,
            logWrite = true,
        } = options;
        const wrapperRecord = chatMessage ?? getMessageRecord(messageId);
        const target = resolveContextChatTarget(messageId, wrapperRecord);
        const targetMessage = target.record;
        if (!targetMessage) {
            throw new Error(`[${SCRIPT_NAME}] Không tìm thấy tầng ${messageId} có thể ghi lại trong context.chat`);
        }

        applyMessageText(targetMessage, normalizedMessage);

        const topWindow = window.top;
        const saveChat = typeof topWindow?.saveChat === 'function'
            ? topWindow.saveChat.bind(topWindow)
            : (typeof target.context?.saveChat === 'function' ? target.context.saveChat.bind(target.context) : null);

        if (persist && typeof saveChat === 'function') {
            try {
                await saveChat();
            } catch (error) {
                console.error(`[${SCRIPT_NAME}] rewriteMessage:saveChat:failed`, {
                    messageId,
                    error: error?.message || String(error),
                    stack: error?.stack,
                });
                throw error;
            }
        }

        if (reload && typeof topWindow?.reloadCurrentChat === 'function') {
            try {
                await topWindow.reloadCurrentChat();
            } catch (error) {
                console.error(`[${SCRIPT_NAME}] rewriteMessage:reloadCurrentChat:failed`, {
                    messageId,
                    error: error?.message || String(error),
                    stack: error?.stack,
                });
                throw error;
            }
        }

        const logMessage = `[${SCRIPT_NAME}] Đã ghi lại tầng ${messageId}`;
        if (logWrite) {
            console.log(logMessage);
        }
        if (notify && typeof toastr !== 'undefined') {
            toastr.success(logMessage);
        }
    }

    async function fixMessageTagsById(messageId, options = {}) {
        const { notify = false, force = false } = options;
        if (!Number.isInteger(messageId) || messageId < 0) {
            const error = new Error(`[${SCRIPT_NAME}] Số tầng không hợp lệ: ${messageId}`);
            if (notify) {
                toastr.error(error.message);
            }
            throw error;
        }

        if (processingMessageIds.has(messageId)) {
            return {
                changed: false,
                skipped: true,
                reason: 'processing',
                message_id: messageId,
            };
        }

        processingMessageIds.add(messageId);
        try {
            const chatMessage = getMessageRecord(messageId);
            if (!chatMessage) {
                const result = {
                    changed: false,
                    skipped: true,
                    reason: 'message_not_found',
                    message_id: messageId,
                };
                if (notify) {
                    toastr.warning(`[${SCRIPT_NAME}] Không tìm thấy tầng ${messageId}`);
                }
                return result;
            }

            const originalMessage = getMessageText(chatMessage);
            const normalized = normalizeTagBlocks(originalMessage);
            const normalizedMessage = normalized.message;
            const normalizedResult = normalized;
            const shouldWrite = force
                ? normalizedMessage !== normalizeNewlines(originalMessage)
                : normalizedResult.changed;

            if (!shouldWrite) {
                if (notify) {
                    const tip = normalizedResult.skipped
                        ? `[${SCRIPT_NAME}] Tầng ${messageId} chưa xử lý: ${normalizedResult.reason}`
                        : `[${SCRIPT_NAME}] Tầng ${messageId} không cần sửa`;
                    toastr.info(tip);
                }
                return {
                    ...normalizedResult,
                    message_id: messageId,
                };
            }

            await rewriteMessage(messageId, chatMessage, normalizedMessage, { notify });
            return {
                ...normalizedResult,
                message_id: messageId,
            };
        } catch (error) {
            console.error(`[${SCRIPT_NAME}] fixMessageTagsById:failed`, {
                messageId,
                error: error?.message || String(error),
                stack: error?.stack,
            });
            if (notify) {
                toastr.error(`[${SCRIPT_NAME}] Xử lý tầng ${messageId} thất bại: ${error?.message || String(error)}`);
            }
            throw error;
        } finally {
            processingMessageIds.delete(messageId);
        }
    }

    async function fixLatestMessageTags(options = {}) {
        return fixMessageTagsById(getLastMessageId(), options);
    }

    function mountApi() {
        const root = getRootWindow();
        root[GLOBAL_API_NAME] = {
            normalizeTagBlocks,
            fixMessageTagsById,
            fixLatestMessageTags,
            unload: unload,
            resetMount: resetMount,
        };
        // Kiểm tra tương thích.
        if (typeof initializeGlobal === 'function') {
            initializeGlobal(GLOBAL_API_NAME, root[GLOBAL_API_NAME]);
        }
    }

    function registerEvents() {
        if (typeof eventMakeLast === 'function' && typeof tavern_events !== 'undefined') {
            listenerStops.push(eventMakeLast(tavern_events.GENERATION_ENDED, async (messageId) => {
                await fixMessageTagsById(messageId);
            }));

            listenerStops.push(eventMakeLast(tavern_events.MESSAGE_EDITED, async (messageId) => {
                await fixMessageTagsById(messageId);
            }));
        }
    }

    function unload() {
        while (listenerStops.length > 0) {
            const stop = listenerStops.pop();
            try {
                if (stop && typeof stop.stop === 'function') {
                    stop.stop();
                } else if (typeof stop === 'function') {
                    stop();
                }
            } catch (error) {
                console.warn(`[${SCRIPT_NAME}] Gỡ listener thất bại`, error);
            }
        }

        const root = getRootWindow();
        if (root[GLOBAL_API_NAME]) {
            try {
                delete root[GLOBAL_API_NAME];
            } catch (_) {
                root[GLOBAL_API_NAME] = undefined;
            }
        }

        root[LOADED_FLAG] = false;
        console.log(`[${SCRIPT_NAME}] Đã gỡ tải`);
    }

    function resetMount() {
        unload();
        mountApi();
        registerEvents();
        const root = getRootWindow();
        root[LOADED_FLAG] = true;
        console.log(`[${SCRIPT_NAME}] Đã reset mount`);
    }

    const init = async () => {
        const root = getRootWindow();
        if (root[LOADED_FLAG]) {
            console.log(`[${SCRIPT_NAME}] Phát hiện instance cũ, gỡ trước rồi tải lại`);
            try {
                if (typeof root[GLOBAL_API_NAME]?.unload === 'function') {
                    root[GLOBAL_API_NAME].unload();
                } else {
                    root[LOADED_FLAG] = false;
                }
            } catch (error) {
                console.warn(`[${SCRIPT_NAME}] Gỡ instance cũ thất bại, tiếp tục thử tải lại`, error);
                root[LOADED_FLAG] = false;
            }
        }

        root[LOADED_FLAG] = true;
        mountApi();
        registerEvents();

        console.log(`[${SCRIPT_NAME}] Script đã tải`);
        console.log(`[${SCRIPT_NAME}] Kích hoạt thủ công: ${GLOBAL_API_NAME}.fixLatestMessageTags({ notify: true })`);
        if (typeof toastr !== 'undefined') {
            toastr.success(`[${SCRIPT_NAME}] Script đã tải`);
        }
    };

    if (typeof $ !== 'undefined') {
        $(init);
    } else {
        setTimeout(init, 1000); // Dự phòng.
    }

})();

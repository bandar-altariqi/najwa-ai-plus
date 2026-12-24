---
name: arabic-text
description: Write or review Arabic for Najwa AI Plus (renderer/i18n-ar.js, Arabic screens, Arabic replies to Bandar). Plain Arabic as a person writes it, no attached pronouns, الهاتف not الجوال. Use it whenever Arabic is added or changed, before committing.
---

# Arabic text

Bandar reads every Arabic screen. Text that sounds translated, or that uses
the forms below, gets sent back. Follow these rules the first time.

## Rules

1. **No attached pronouns.** Never ـها، ـه، ـك، ـكم، لها، له، به، بها، منه،
   فيها، عليه، يمكنك، لديك، عندك. Name the thing again, or rephrase.
   - لا يمكن استرجاعها → لا توجد طريقة لاسترجاع كلمة المرور
   - على كل أجهزتك → على كل الأجهزة
   - ولا يُحفظ محتواها → ولا يُحفظ محتوى أي طلب
   - حمّله من الإعدادات → حمّل النموذج من الإعدادات
   - يمكنك تغيير ذلك → لتغيير ذلك: الإعدادات ← …
   - هاتفك / رسالتك / محادثاتك → الهاتف / الرسالة / المحادثات
   - Avoid ـي (my) too: السماح لهاتفي → السماح للهاتف; محادثاتي → المحادثات.
   - Also avoid نفسه / نفسها / وحده where a plain word works (فقط، مباشرة، هذا الجهاز).
2. **الهاتف, never الجوال.** Plural هواتف (never هاتفات).
3. **Plain Modern Standard Arabic (فصحى بسيطة), short and natural.** Not word
   for word from the English, and not dialect: no colloquial words in app text
   (يصير، صار، شغّال، مرة ثانية، يرجع، تحب، تتكلم، عشان، يبي). Use يعمل، أصبح،
   مرة أخرى، يعود، تريد، تتحدث. Short sentences. A verb instead of تم / يتم + noun
   (حُذف, not تم الحذف). No stiff phrases such as قيد الكتابة، بالفعل، عملية،
   إجراء where a simple word works.
4. **Same terms everywhere.** تحميل (download), بدون إنترنت (offline),
   الكمبيوتر (computer), إعادة الإنشاء (regenerate), معالج الرسومات (GPU),
   الإعدادات ← النماذج والمزوّدون (Settings → Models & providers),
   كلمة مرور المزامنة (sync passphrase), ربط (pair; مرتبط، غير مرتبط، إلغاء الربط), never إقران.
5. **Mixed Arabic and Latin.** Text that mixes Arabic with English names,
   URLs or code can show in the wrong order:
   - Put a space after و before a Latin word: Ollama و LM Studio (not وLM).
   - Don't end a sentence on a URL fragment like https:// ; add U+200E (LRM)
     after it, or move it into the middle of the sentence.
   - Don't wrap Latin words in brackets at a line break; use commas instead.
   - Don't give mixed text `dir: 'auto'` when it can start with a Latin
     name: the whole line then runs left to right.
6. **Keep the placeholders.** Every `{}` in the English key stays in the
   Arabic (or `{1}`, `{2}` by number). Keys stay exactly as the app's English.

## Check before committing

1. `node --test test/i18n.test.js` (keys still in the app, placeholders kept).
2. Search the values for the forbidden forms. List any word that ends in
   ها، ه، ك or ي and check each one:

   ```bash
   python3 - <<'EOF'
   import re, collections
   s = open('renderer/i18n-ar.js').read()
   vals = re.findall(r"^    '(?:[^'\\]|\\.)*': '((?:[^'\\]|\\.)*)'", s, re.M)
   c = collections.Counter(w for v in vals for w in re.findall(r"[\u0600-\u06FF]+", v)
                           if re.search(r"(ها|ه|ك|كم|ني|ي)$", w))
   print(' '.join(f"{w}:{n}" for w, n in c.most_common()))
   EOF
   ```

   Words like هذه، ذلك، هناك، المحرك، يشارك are fine. Pronouns are not.
3. Look at the screen in Arabic (see the verify skill: screenshots, and the
   ui-check run sets Arabic): right to left, Latin names and URLs in order.

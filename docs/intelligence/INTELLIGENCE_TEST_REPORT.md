# تقرير الاختبارات

1. برمجية: 18/18 ناجحة (بنموذج محاكى).
2. بيانات محاكية: ضمن ما سبق.
3. نموذج فعلي: معلقة.
4. تقييم بشري للهجات واللغات: معلق.
5. إنتاجية: على الوكيل الرئيسي.
   السيناريوهات (204): منها 76 للتطوير و128 محجوبة في `heldout.txt` (`npm run eval -- --heldout`). توزيع مجموعة التطوير: لهجات 27، لغات 20، مختلطة 7، محادثة 7، تفاوض 7، خصوصية 3، بحث 3، تعثر 2.لا توجد سيناريوهات صور وصوت.

## تحديث 2026-12-26: 500 سيناريو

- 500 سيناريو غير مكرر: لهجات 150، لغات 80، مختلط وأخطاء 50، محادثة ومهام متعددة 50، بحث 50، مقارنة وتفاوض 40، فشل 30، صوت وصور وملفات 25، خصوصية 25.
- للتطوير 372 و128 في `heldout.txt` (كتبها مطوّر التعليمات، فليست محجوبة فعلًا).
- لم تُشغَّل على نموذج حقيقي. العدد ليس نتيجة دقة.
- حكم التقييم الآلي يقارن النية وتغيّر المهام فقط؛ الردود وسيناريوهات الخصوصية والفشل تحتاج مراجعة بشرية.

## تحديث 2026-12-26: السياق السابق وفصل القياس (TA-01)

- المشروع 134/134، وحدة الذكاء 18/18، بنموذج محاكى. لم يُستدعَ نموذج حقيقي.
- `server/wa-context.test.ts`: تعديل طلب وإلغاؤه مع بقاء الآخر دون تغيير، وفصل الاستخدام والرجوع عن صحة النية والإجراء، وخلو التقرير من النص.
- `server/wa-worker.test.ts`: التسلسل نفسه عبر Worker وDurable Object.
- أُصلح: تعديل الطلب كان يضيع إذا ردّ التطبيق بنصه الخاص (طلب عقار بلا استعلام عام).
- أُصلح في التقييم: الإجراء كان يُحسب صحيحًا ولو تغيّر الطلب الآخر، وأول سيناريو سياق كان يطلب إنشاء طلب موجود.

## تحديث 2026-12-26: الإلغاء (TA-02)

- المشروع 148/148، وحدة الذكاء 18/18، بنموذج محاكى.
- `server/wa-cancel.test.ts` (13) واختبار عبر Worker في `server/wa-worker.test.ts`.

## تحديث 2026-12-26: حارس الإلغاء (TA-03)

- المشروع 152/152، وحدة الذكاء 18/18، بنموذج محاكى. لم يُستدعَ نموذج حقيقي.
- أُصلح: «تمّ إلغاء طلبك» و`Your booking was successfully cancelled` كانتا تفلتان من الحارس. صار يتجاهل التشكيل والتطويل وعلامات التنسيق، ويقبل الظروف الإنجليزية، ومعها صيغ مثل «قمت بإلغاء» و«وأُلغي» و`booking's cancelled`.
- تمر دون تغيير: النفي، والسؤال المنتهي بعلامة استفهام، و«إذا/عند الإلغاء»، وخبر إلغاء فعالية.
- الحد: الكشف ما زال يعتمد على الصيغة. `It was cancelled` وحدها لا تُلتقط لأنها قد تكون خبرًا، وصيغة غير متوقعة قد تفلت.

## تحديث 2026-12-26: السياق ودليل التنفيذ (TA-04)

- المشروع 165/165، وحدة الذكاء 18/18، بنموذج محاكى. لم يُستدعَ نموذج حقيقي.
- «انلغى» و`It was cancelled` تُحجب إذا كان الكلام عن طلب العميل، وتمر إذا كانت خبر فعالية ليست من طلباته. «تم الإلغاء» و`Cancelled.` تبقى محجوبة إلا في خبر فعالية.
- أُصلح: «تقدر تلغي الحجز من التطبيق» كانت تُحجب.
- التأكيد يحتاج دليلًا من نوع `cancelled` بمعرّف الطلب نفسه، ويكتبه التطبيق باسم الطلب لا بنص النموذج.
- **اعتماد على الخادم:** لا شيء في `server/wa` يسجل هذا الدليل بعد. بعد «إلغاء الطلب» أو «ألغ التذكير» يرد المسار على «هل انلغى؟» بأنه لا يملك ما يثبت ويحيل إلى «طلباتي» و«تذكيراتي». يلزم ربط كل طلب برابط عروضه وتذكيره، ثم تمرير النتيجة في `Config.evidence`.
- الحدود: الكشف لفظي، وقوائم الفعاليات ومقدمي الخدمة قصيرة. خبر إلغاء لغير فعالية (قرار مثلًا) يُحجب إذا كانت للعميل طلبات مفتوحة. والمسار الحالي لا يحفظ الطلبات، فيعتمد على ألفاظ الرسالة والسجل.

## TA-05: the chosen request must agree with the words (2026-12-27)

Reproduced: «ألغ الشقة», the model chose `cancel` for the technician and proof for the technician
was supplied; the technician was removed and its cancellation confirmed.

Now (`server/intelligence/quality/target.ts`, used by the engine and by the WhatsApp path): before
any state changes, every chosen request must be supported by the message — its name, an everyday
Arabic/English synonym, its place in the listed order («الأول», "the second"), «الكل»/"both", or a
bare cancel when only one request is open. Otherwise no cancellation is applied, both requests stay,
proof is ignored, and the customer is asked which one. Other changes in the same message are kept.

Local results, mocked model only: project tests 176/176, intelligence tests 18/18, typecheck,
format and `wrangler deploy --dry-run` passed. The 8 cancel scenarios in the development set are
accepted; three of them were first refused and are what the synonym list and the «لا ترسل» forms were written from. The
held-out set was not used. One existing engine test cancelled the flat for the message
«أبي فني مكيف»; its message is now «ألغ الشقة».

Limits:

- The check is word-based with a short synonym list. A correct choice named another way (for
  example «ألغه» after talking about one request) is asked about instead of applied.
- Other languages: cancel verbs are recognised in Arabic and English only.
- Only `cancel` is checked. A wrong `update` target is not detected.
- Existing routing, unchanged: a message containing «الشقة» that also asks for a quote is routed to
  property search instead of the quote preview.

## TA-06: a change reaches only the request the words support (2026-12-27)

Reproduced: «غيّر ميزانية الشقة إلى ٣٠ ألف» with the model choosing `update` for the technician
changed the technician. It happened in the engine and on the WhatsApp path, in all five languages.

Now (`unclearUpdate` in `server/intelligence/quality/target.ts`, used by both paths): before state
changes, every updated request must be supported by the message — its name, a short synonym list in
Arabic, English, Urdu, Hindi and Bengali, a clear place («الأول», "the second one"), «الكل»/"both",
the only open request, or our own unanswered question about one request. If any choice is not
supported, no update from that answer is applied, its actions are dropped, and the customer is asked
which request, in their language. A `create` that repeats an open goal with other details counts as
a change. `applyTaskOps` now also ignores `update` and `cancel` for done or cancelled requests.
When the model fails, nothing changes and «غيّر ميزانية…» (and the Urdu, Hindi and Bengali forms)
gets the "nothing was changed" reply.

Routing: a message asking for work on a property (maintenance, cleaning, plumbing, a quote) is no
longer turned into a property search because it mentions «الشقة».

Local results, mocked model only (`server/wa-update.test.ts`, 15 tests): project tests 191/191,
intelligence tests 18/18, typecheck, format and `wrangler deploy --dry-run` passed. Of the 17
`update` scenarios in the development set, 16 are accepted and one is asked about («خلها دورين مو
أرضي»: only the meaning of floors points at the apartment). The held-out set was not used. One
context test had the model change both requests for «عدل الأول وبس»; its message now names both, so
it still measures a change to the second request.

Limits:

- Word-based. A right choice that the words only imply (floors, rooms, a colour) is asked about.
- Urdu, Hindi and Bengali were written and tested by the model that wrote the code; no native
  speaker has reviewed them. Cancel verbs are still Arabic and English only.
- Romanised Urdu, Hindi and Bengali are not matched against non-Latin goals and get an English
  question.
- Only which request changes is checked, not whether the new value is what the customer said.
- No paid model run, nothing sent, nothing deployed or merged.

## TA-07: excluded requests and wrong values (2026-12-27)

Reproduced on 6794121: «غيّر ميزانية الكل إلا الفني» changed the technician too, «الكل إلا الشقة»
changed the apartment, and «غير ميزانية الشقة إلى ٢٠ ألف» accepted 30000 from the model.

Now:

- «الكل»/"both" means every open request except the excluded ones («إلا», «ما عدا», «باستثناء»,
  «غير», «مو», "except", "other than", «کے علاوہ», «को छोड़कर», «ছাড়া»). An exception that names no
  request is asked about. Cancellation honours the same exceptions.
- `server/intelligence/quality/values.ts`: a number in a change must be one the customer wrote for
  that request, read from Arabic, Persian, Devanagari, Bengali or Latin digits and from number words
  and thousands. A negated, replaced or alternative amount does not count, and an amount of 1000 or
  more that no change recorded is asked about. A bare «٣٠» is not taken as 30000.

Local results, mocked model only: project tests 203/203, intelligence tests 18/18, typecheck,
format and `wrangler deploy --dry-run` passed. «عدل الأول وبس» is back as a refusal when the model
changes both. Four older test messages asked for a change without any amount while the mock wrote
one; they now state the amount.

Limits:

- Only numbers are checked. A wrong city, date in words or other text value is not detected.
- A computed value («زود ٥ آلاف») is asked about, as is anything said with a number word the list
  does not have. Urdu, Hindi and Bengali number words cover ten and the tens only.
- Values of a new request are not checked, only changes to an existing one.
- Word-based; no native speaker review; no paid model run, nothing sent, deployed or merged.

## TA-08: hours, days and cities (2026-12-27)

Reproduced on 63b3c01: «الساعة ٥ العصر» accepted 05:00 and «الصبح» accepted 17:00; «مدينة الشقة إلى
جدة» accepted الدمام; «بكرة» accepted 2027-01-14; «يوم ٣ يناير ٢٠٢٧» refused the correct
2027-01-03, because 2027 looked like an unrecorded amount of money.

Now, on both the engine and the WhatsApp path (`quality/moments.ts`, `quality/details.ts`):

- The message and the saved value are read the same way, then compared. Days count from today in
  `Asia/Riyadh`, not UTC. Morning, noon, afternoon and night set the hour; a bare «٥» is asked about.
- A city is compared across Arabic, English, Urdu, Hindi and Bengali spellings from a list of about
  thirty. A district must appear in the message.
- A negated, replaced or alternative day, hour or city does not count. A day or hour that was asked
  for and not saved is a mismatch, and so is an update that saves nothing.
- Prompt v1.1.0 gives the model `today` and `timezone`, and tells it not to add a day or hour.

Local results, mocked model and a fixed clock (2026-12-26T22:25Z, the 27th in Riyadh): project tests
212/212 with `CHECK_TIMER=1`, intelligence tests 18/18, typecheck, format and
`wrangler deploy --dry-run` passed.

Limits:

- **A day the customer did not write is asked about, even today's.** «الساعة ٥ العصر» with a model
  value of today's date and 17:00 is refused unless that date was already saved.
- «يوم الأحد» on a Sunday, «الأسبوع الجاي», and «الاثنين» without «يوم» or «الجاي» are asked about.
- `3/1` is day then month, also in English. Everyone is assumed to be on Riyadh time.
- A city outside the list, or a district written in another script than the message, is asked about.
- Urdu, Hindi and Bengali day and hour words are a short list with no native speaker review.
- Values of a new request are not checked (checked since TA-09). Other text fields are not checked.
- Word-based; no paid model run, nothing sent, deployed or merged.

## TA-09: new requests (2026-12-27)

Reproduced on 1253501 with `create` operations and no open tasks, on both paths: the model saved
الدمام for جدة, 17:00 for «٥ الصبح», 2027-01-14 for «بكرة» and 30000 for «٢٠ ألف».

Now (`quality/created.ts`):

- Each new request's city, district, day, hour and amount must have been written for it. A value
  that matches is saved. One that does not is left out, the rest of the request is saved, and the
  customer is asked only for the missing item, in Arabic, English, Urdu, Hindi or Bengali.
- Wrong words are also removed from the request's goal. On such a turn no quote request is built and
  the model's reply is not sent. Open requests, and correct changes in the same message, are kept.
- A quote request is also held when its own text has a city, day, hour or large amount the customer
  never wrote, including on the fallback path.
- Fixed on the way: a number or city after «، و…» could be credited to the previous request, and a
  change could be refused because a new request in the same message had its own value.

One existing Worker test sent the message «طلبين» while the mocked model saved الرياض and اليوم; the
message now says them.

Local results, mocked model and a fixed clock: project tests 222/222 with `CHECK_TIMER=1`,
intelligence tests 18/18, both typechecks, format and `wrangler deploy --dry-run` passed. The
development set was rechecked for update targets: 17 scenarios, 1 asked about, as before. No held-out
scenario was used.

Limits:

- **Two new requests where one is not named by a word the guard knows** (the model says «سباك»
  and the message «المغسلة تسرب») cannot be told apart: it may ask a needless question, or accept
  their values swapped.
- An invented value is asked about, including a city or day the model assumed. An unnumbered count
  («فني» saved as 1) is kept.
- From and to were not told apart. Fixed in TA-10 (below), for cities.
- Only cities, days, hours, amounts, counts and districts are checked. Other text is not.
- A request is saved when one field is missing; its quote waits for the answer.
- Word-based; no paid model run, nothing sent, deployed or merged.

## TA-10: origin and destination, and two requests in one message

Reproduced on e00fb71 with «أبي أنقل عفش من جدة للرياض بكرة، والمغسلة تسرب بالدمام اليوم»: a
reversed route was saved, the two dates could be exchanged, الدمام was accepted as the destination,
and the plumber was asked for a city that had been written.

Now:

- **Direction** (`quality/direction.ts`): a city is saved as an origin or destination only when the
  words say so (من، ل، إلى، وجهة، from, to, سے/تک, से/तक, থেকে/পর্যন্ত and a few verbs) or nothing else
  it could be. Districts in `from`/`to` are held to the same rule. A turned value is left out, not saved and not put in a quote; the customer is asked
  «من أي مدينة؟» and/or «إلى أي مدينة؟». The same applies to a later change, a goal name and the
  quote text on both paths.
- **Two requests** (`quality/created.ts`): the message is cut at «و»، commas and the next request's
  name. «المغسلة»، «الحنفية»، «العفش»، «sink», «furniture» and their like now name their service
  (`services` in `quality/target.ts`). A detail that no request owns alone is asked about, and only
  that detail.
- **Later corrections**: «لا العكس» swaps the two ends of the one open request that has them;
  «الوجهة الدمام» and «actually deliver to Dammam» reach it without asking which request.

Evidence (mocked model, fixed clock), in `server/wa-update.test.ts`:

| Case                                               | ar, en, ur, hi, bn |
| -------------------------------------------------- | ------------------ |
| Both directions saved as written                   | accepted           |
| Same message, model turns them                     | asked from and to  |
| City or date of one request put on the other       | left out and asked |
| Later correction of the route, as written / turned | applied / refused  |
| Quote from the old router, as written / turned     | sent / held        |

Project tests 243/243 with `CHECK_TIMER=1`, intelligence tests 18/18, both typechecks and
`wrangler deploy --dry-run` passed. Prettier passes on `server/wa`, `server/intelligence` and the
tests; `npm run format:check` also lists `src/Personal.tsx`, `src/personal.css`,
`server/conversation.ts` and `server/discovery.ts`, which this task did not touch. Development set:
17 update scenarios, 1 asked about, as before. No held-out scenario was used.

Limits:

- A district or address in `from`/`to` must be written and not marked as the other end. It is read
  by its words, so a translated or reworded value is asked about. In a quote text only a district
  that changed ends is caught, not one that was never written.
- «أنقل عفش جدة الرياض» and «بين جدة والرياض» give no direction, so both ends are asked.
- The service names are a short list. A second request named by none of them and joined without «و»
  or a comma may still share the first one's details, or cause a needless question.
- A word of another service in a one-request message («السخان» while asking for an electrician) can
  cause a needless question when two cities or days are written.
- A quote text that names no listed service is checked against the whole message when the message
  names at most one.
- The test cases are written, not collected from customers. No paid model run, nothing sent,
  deployed or merged.

## TA-11: a district nobody wrote, and two services with nothing between them (2026-12-27)

Reproduced on f679d60 with failing tests (19 red). With «أبي نقل عفش من النرجس للملقا سباك بكرة في
جدة» the move borrowed the plumber's city and day, and a quote text could name a district the
customer never wrote.

Now:

- **Separate context** (`quality/created.ts`, `quality/values.ts`): a provider's name (سباك،
  كهربائي، سطحة and their translations) or a second listed service starts its own stretch even with
  no «و» or comma. Across such a cut no city, day or district is shared; what is missing is asked.
- **Districts** (`quality/places.ts`): a district in a quote text or a new request's name must have
  been written by the customer, now or earlier, or be saved on a request for the same service.
  Otherwise the quote is not sent, the name is saved without it, and the customer is asked
  «أي حي أو موقع؟».

Evidence (mocked model, fixed clock), in `server/wa-update.test.ts`: the reported message in both
orders; seven Arabic dialect messages, English, Urdu, Hindi and Bengali; invented and written
districts; a change beside a new request; and ordinary wording that must still be sent («في السقف»،
«خزان المياه»، «للمعاينة», "living room", "to the workshop").

Run in an isolated cloud container: project tests 262/262 with `CHECK_TIMER=1`, intelligence tests
18/18, both typechecks, Prettier on `server/wa`, `server/intelligence` and the tests, and
`wrangler deploy --dry-run` passed. No held-out scenario, paid model run, customer data, external
message, merge or deploy.

Limits:

- There is no list of all districts. A name is recognised after «حي»، «منطقة»، «شارع», beside
  "district" or "area" (and the Urdu, Hindi and Bengali words), after a city, beside a city as a part
  of its own, after a compass word or compound name, after «من/إلى» in a move, or from a short list of
  common ones. An unlisted name after «في» alone («صيانة مكيف في المعادي بجدة») was not caught
  here; TA-12 below covers it.
- A district written in one script and returned by the model in another is asked about.
- Two services joined by «و» or a comma with nothing of their own still share the city.
- The provider names are a short list. In a change to a saved request, only they cut a stretch.
- Correction (TA-12): this line first said that «لا يبرد» or «من موقع العميل» in a quote text made
  the bot ask for the city again. That was wrong. The repeated question came from the customer's own
  message («المكيف ما يبرد بجدة» was read as turning جدة down); fixed in TA-12.
- The test messages are written, not collected from customers.

## TA-12: an unlisted place after «في», and a confirmed city asked again (2026-12-27)

Reproduced on ed7e296 with failing tests (7 red). «صيانة مكيف في المعادي بجدة» went into a quote
text although the customer wrote only جدة, and «المكيف ما يبرد بجدة» made the bot ask for the city
it had just been given.

Now:

- **Places** (`quality/places.ts`): a place phrase after «في، داخل، عند، قرب، جنب» or
  "in, at, near, inside" (and Urdu/Hindi "… میں / में" after a city, or an attached «بال/فال»
  beside a city) is kept only if its first word is ordinary service vocabulary or the customer wrote
  it. Otherwise the phrase is left out of the quote text and of a new request's name. No list of
  district names is involved. Marked or listed districts are still asked about, as in TA-11.
- **Denials** (`quality/values.ts`): a «ما/لا/not» turns a city down only when what follows it is
  about the place (a preposition, «ساكن», «ترسل», "want" and the like), not a fault («ما يبرد»).
- **Later change** (`quality/created.ts`): after the city changes, earlier turns about that request
  no longer support the old city or its places.

Simulation (mocked model, fixed clock, `server/wa-update.test.ts`): a written district, made-up
ones (Arabic, English, Urdu, Hindi), no city at all, a fault phrased with «ما/لا» before the city,
denied cities, a city changed in a later message, and two requests kept apart.

Run in an isolated cloud container: project tests 270/270 with `CHECK_TIMER=1`, intelligence tests
18/18, both typechecks, Prettier on `server/wa`, `server/intelligence` and the tests, and
`wrangler deploy --dry-run` passed. No paid model run, customer data, external message, merge or
deploy.

Limits:

- A bare name with no such word before it («صيانة مكيف المعادي جدة»), or after «وسط» or «لدى», can
  still pass.
- Only the first word of a phrase is judged: a made-up name that starts with an ordinary word passes
  whole, and an ordinary detail missing from the vocabulary that the customer did not write is left
  out too.
- A place the customer did write is left out if the model returns it in another script or wording.
  It is left out without a question; the customer sees the text before approving it.
- Denials are read from a word list. A denial built on a verb that is not on it is not recognised.
- Attached Bengali forms are not handled.
- An unwritten span such as «في حدود يومين» is not caught by the time check, as before.
- The test messages are written, not collected from customers. Mocked results say nothing about how
  often the real model adds a place.

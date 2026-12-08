# استرجاع العملاء · Customer recovery (Salla)

نظام يربط متجركِ في **سلة** ويعرض:

| ماذا تحصلين عليه | المصدر |
|---|---|
| الزوار الذين دخلوا المتجر **ولم يشتروا**، مع المنتجات والصفحات التي زاروها، ووقت التصفح وعمق التمرير | كود التتبع في المتجر |
| **المرحلة** التي توقف عندها كل زائر: تصفّح ← شاهد منتجاً ← أضاف للسلة ← فتح السلة ← بدأ إتمام الطلب ← الشحن ← الدفع | كود التتبع + سلة |
| **الخريطة الحرارية** لكل صفحة (جوال / كمبيوتر) + أكثر العناصر نقراً + نسبة من وصل لكل عمق في الصفحة، وخريطة لكل عميل على حدة | كود التتبع |
| **بيانات التواصل** (الاسم، الجوال، البريد) للعميل المسجّل دخوله في سلة أو صاحب السلة المتروكة | سلة |
| **السلات المتروكة** مع المنتجات والقيمة ورابط السلة والمرحلة التي وصلوا لها | سلة (API + Webhook) |
| **درجة الجدية** (ساخن/دافئ/بارد) و**توصيات** بما يجب فعله لتحويله لعميل مؤكد | محرك قواعد في `packages/shared/src/recovery.ts` |
| **3 رسائل جاهزة** بصياغة احترافية (تذكير لطيف، عرض مساعدة، عرض خاص) قابلة للتعديل، مع زر واتساب مباشر | نفس المحرك |

الواجهة: **استرجاع العملاء** في القائمة الجانبية (`/recovery`) — تبويبات: نظرة عامة، زوار لم يشتروا، السلات المتروكة، الخريطة الحرارية، الربط والإعداد.

## التركيب (3 خطوات)

1. **كود التتبع** — من تبويب *الربط والإعداد* انسخي السطر:
   ```html
   <script async src="https://<your-app>/api/t/pk_xxxxxxxx.js"></script>
   ```
   وضعيه في متجر سلة: *المتجر الإلكتروني ← تخصيص المتجر ← إضافة كود مخصص (Head)*.
   تظهر علامة «الكود يعمل» بعد أول زيارة.
2. **ربط حساب سلة** — في *التكاملات ← سلة* أدخلي `accessToken` لتطبيقكِ في سلة واضغطي *تحقق*.
   بعدها: زر *مزامنة من سلة* في تبويب السلات المتروكة، ومزامنة تلقائية كل 30 دقيقة.
3. **الإشعارات الفورية (Webhook)** — في إعدادات تطبيقكِ على سلة (Salla Partners) أضيفي رابط
   `https://<your-app>/api/webhooks/salla/<tenantId>` بطريقة **Signature**، وفعّلي الأحداث:
   `abandoned.cart`، `abandoned.cart.purchased`، `order.created`، `customer.updated`/`customer.login`.
   ضعي سر التوقيع في حقل `webhookSecret` في صفحة التكاملات.

> لا يظهر أي شيء كمتصل قبل التحقق المباشر من سلة. بدون ربط سلة يعمل كود التتبع والخريطة الحرارية،
> لكن بيانات التواصل تظهر فقط للزوار المسجّلين دخولهم الذين يعرّفهم ثيم سلة (Twilight SDK).

## كيف تُحدَّد المرحلة

- الصفحات تُصنَّف من روابط سلة: المنتج `/…/p<id>`، التصنيف `/…/c<id>`، `/cart`، `/checkout` (و`…/shipping`، `…/payment` إن ظهرت)، صفحة الشكر.
- الإضافة للسلة: من حدث سلة `cart::item.added` (Twilight) أو الضغط على زر «أضف للسلة».
- السلة المتروكة من سلة تبدأ بمرحلة «أضاف للسلة»، وترتفع تلقائياً إن كان كود التتبع رأى العميل نفسه (نفس رقم عميل سلة) في الشحن أو الدفع.
- نفس عميل سلة على أكثر من جهاز ⇒ ملف واحد (دمج تلقائي).
- `order.created` يحوّل الزائر لـ«اشترى» ويغلق سلاته كـ«مستردة».

## الخصوصية (نظام حماية البيانات الشخصية PDPL)

- الكود **لا يسجّل** ما يُكتب في الحقول، فقط: الصفحة، موضع النقرة (‰ من العرض والطول) ونص الزر، عمق التمرير، الوقت.
- يحترم `Do-Not-Track`، ويمكن إيقافه حتى موافقة الزائر: `window.ABAYA_TRACK_CONSENT = false` قبل تحميل الكود.
- الأحداث الخام تُحذف تلقائياً بعد **90 يوماً**.
- **الإرسال الآلي** (واتساب للأعمال / البريد) مسموح فقط لمن وافق على الرسائل التسويقية في سجل العملاء،
  وإلا يرجع `CONSENT_REQUIRED`. المراسلة اليدوية من واتساب المتجر متاحة دائماً وتُسجَّل في سجل التواصل.
- أضيفي في سياسة خصوصية متجركِ أنكِ تحللين التصفح لتحسين التجربة.

## API

| Method | Path | |
|---|---|---|
| GET | `/api/t/:publicKey.js` | كود التتبع (عام) |
| POST | `/api/t/:publicKey/collect` | دفعات الأحداث، `text/plain` JSON، حتى 50 حدثاً (عام، CORS مفتوح) |
| POST | `/api/webhooks/salla/:tenantId` | Webhooks سلة، `x-salla-signature` = HMAC-SHA256(raw body, webhookSecret) |
| GET/PUT | `/api/recovery/setup` · POST `/setup/rotate-key` | الإعداد والكود والنطاقات المسموحة |
| POST | `/api/recovery/sync` | مزامنة السلات المتروكة من سلة |
| GET | `/api/recovery/overview?days=` | المؤشرات والقمع |
| GET | `/api/recovery/visitors` · `/visitors/:id` · PATCH `/visitors/:id` | الزوار، الملف الكامل، الحالة |
| GET | `/api/recovery/carts` · `/carts/:id` · PATCH `/carts/:id` | السلات المتروكة |
| GET | `/api/recovery/pages` · `/heatmap?path=&device=` | الصفحات والخريطة الحرارية |
| POST | `/api/recovery/messages` · `/contact` | توليد الرسائل، تسجيل/إرسال التواصل |

## Verification status

Tested here with an automated end-to-end suite (`apps/api/test/recovery.e2e-spec.ts`) and a real
Chromium session against a simulated storefront carrying the tracker, plus signed webhook payloads.
**Not yet verified against a live Salla store**: the Salla docs site was unreachable from the build
environment, so the abandoned-carts endpoint (`GET /admin/v2/carts/abandoned`), payload field names
and the Twilight `salla.config.get('user.*')` keys follow Salla's published v2 API from memory.
Parsing is defensive (`apps/api/src/modules/recovery/salla.ts`); check one real sync and one real
webhook after connecting and adjust the mapper if a field differs.

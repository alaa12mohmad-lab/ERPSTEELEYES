// تطبيع رقم الفاتورة للمقارنة — نفس accounting.invoice_key في قاعدة البيانات:
//   أرقام هندية/فارسية ← عربية، حروف كبيرة، دون أصفار بادئة، ودون مسافات وفواصل (- _ / \ . # : ، ,)
export const invKey = (s) => {
  const t = String(s ?? '').replace(/[٠-٩]/g, (d) => '٠١٢٣٤٥٦٧٨٩'.indexOf(d)).replace(/[۰-۹]/g, (d) => '۰۱۲۳۴۵۶۷۸۹'.indexOf(d)).toUpperCase()
    .replace(/(^|[^0-9])0+([0-9])/g, '$1$2').replace(/[\s\-_/\\.#:،,]+/g, '');
  return t || null;
};

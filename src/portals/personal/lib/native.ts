/** داخل تطبيق آيفون يضع ios/Tawallaha/bridge.js هذه العلامة قبل تشغيل الصفحة. */
export const isNative = () => (window as Window & { tawallahaNative?: boolean }).tawallahaNative === true

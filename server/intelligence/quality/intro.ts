/**
 * Removes a self-introduction, and a greeting the customer did not give, from the start of a reply.
 * A reply that would be left empty, or an answer to "who are you", is kept as it is.
 */
const loose = (word: string) => [...word].join('\\p{M}*') + '\\p{M}*'
const hello = ['أهلا', 'اهلا', 'مرحبا', 'يا هلا', 'هلا', 'هلا والله', 'أهلين', 'اهلين', 'يا مرحبا', 'حياك الله', 'حياك', 'hi', 'hello', 'hey'].map(loose).join('|')
const more = ['وسهلا', 'بكم', 'بك', 'فيك', 'فيكم', 'بيك', 'بيكم', 'there', 'again'].map(loose).join('|')
const greeting = new RegExp(`^(?:(?:${hello})(?:\\s+(?:${more}))?\\s*[.!،,:؛…👋🌷]+\\s*)+`, 'iu')
const serviceGreeting = /^(?:[أا]هلا|هلا|مرحبا|حيّاك الله|حياك الله)(?:\s+(?:وسهلا|بك|بكم|فيك|فيكم|بيك|بيكم))*\s+(?:في|بـ?)\s*تولاها[\s.!،,:؛…👋🌷]+/iu
const self =
  /^(?:(?:أنا|انا|معك|معاك|هنا|معكم|معاكم) ت[\p{M}]*و[\p{M}]*ل[\p{M}]*اها|I(?:['’]m| am) Tawallaha)(?![\p{L}])[^.!?؟\n]{0,60}[.!…]+\s*/iu
const whoAreYou = /(?:من|مين) (?:أنت|انت|إنت)|من تكون|وش اسمك|شو اسمك|who are you|what are you/iu
const greeted = /سلام|هلا|مرحبا|أهلا|اهلا|صباح|مساء|\b(?:hi|hello|hey)\b/iu

export function withoutIntro(reply: string, message: string) {
  if (whoAreYou.test(message)) return reply
  const body = reply.replace(serviceGreeting, '')
  const rest = greeted.test(message.replace(/\p{M}/gu, '')) ? body : body.replace(greeting, '')
  return rest.replace(self, '').trim() || reply
}

// Second set, written after the first fixes and never tuned on: checks the rules
// carry over. Mostly unpunctuated (as the on-computer engine writes Hindi) and
// with no speaker labels (speaker null), as a plain transcript has.
'use strict';
const N = null;
module.exports = [
  { name: 'h2 unpunctuated retake', turns: [[N, '{T toh aaj hum baat karenge credit card ke} |0.9| toh aaj hum baat karenge credit card ke hidden charges ke baare mein']] },
  { name: 'h2 false start no punct', turns: [[N, '{S agar aapka} |0.5| agar aapka credit score kharab hai toh loan milna mushkil hai']] },
  { name: 'h2 stumble hum hum', turns: [[N, 'isliye {R hum} hum bolte hain ki budget banao']] },
  { name: 'h2 ki ki', turns: [[N, 'maine socha {R ki} ki yeh scheme sahi hai']] },
  { name: 'h2 Devanagari stumble', turns: [[N, '{R मैं} मैं आपको बताता हूँ कि टैक्स कैसे बचाएं']] },
  { name: 'h2 Devanagari retake', turns: [[N, '{T सबसे पहले आपको अपना} |0.9| {A अरे रुको फिर से} |0.8| सबसे पहले आपको अपना खर्चा लिखना है']] },
  { name: 'h2 umm Hindi', turns: [[N, 'dekhiye {F umm} |0.3| main aapko seedha bata deta hoon']] },
  { name: 'h2 uh uh', turns: [[N, 'so the {F uh} |0.2| {F uh} |0.2| return on that was twelve percent']] },
  { name: 'h2 trap alag alag', turns: [[N, 'har insaan ke {K alag alag} goals hote hain']] },
  { name: 'h2 trap saal dar saal', turns: [[N, 'aur yeh {K saal dar saal} badhta jaata hai']] },
  { name: 'h2 trap thank you thank you', turns: [[N, '{K thank you thank you} itna pyaar dene ke liye']] },
  { name: 'h2 trap number list', turns: [[N, '{K first step hai apna income track karna} |0.7| {K second step hai apna kharcha track karna} |0.7| third step hai bachat ko invest karna']] },
  { name: 'h2 trap same start different point', turns: [[N, '{K sabse badi galti hai bina plan ke invest karna} |0.9| aur sabse badi galti hai panic mein bechna']] },
  { name: 'h2 trap host repeats key word', turns: [[N, 'aapne kaha compounding'], [N, '{K haan compounding} sabse powerful cheez hai']] },
  { name: 'h2 trap emphasis phrase twice', turns: [[N, '{K kabhi bhi nahi} |0.5| kabhi bhi nahi apna emergency fund todna']] },
  { name: 'h2 trap so so', turns: [[N, 'it was {K so so} good honestly']] },
  { name: 'h2 retake English unpunct', turns: [[N, '{T the first thing you need is a} |0.8| the first thing you need is a clear goal for your money']] },
  { name: 'h2 restart in breath Hindi', turns: [[N, '{S toh main kya} toh main kya bol raha tha ki savings zaroori hai']] },
  { name: 'h2 trap similar consecutive claims', turns: [[N, '{K SIP se aap ameer nahi bante} |0.8| SIP se aap disciplined bante ho']] },
  { name: 'h2 trap question asked twice by host for guest', turns: [[N, 'toh aapka first job kya tha'], [N, '{K mera first job ek bank mein tha}']] },
];

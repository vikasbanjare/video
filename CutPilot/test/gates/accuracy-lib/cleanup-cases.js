// Hand-labelled podcast / talking-head moments for the Clean up benchmark.
// Speaker 0 is the host, 1 the guest. See words.js for the markup.
'use strict';
module.exports = [
  // ---------- fillers ----------
  { name: 'um before a point', turns: [[0, 'Toh aaj ka topic hai mutual funds. {F um} |0.3| sabse pehle samajhte hain ki SIP kya hota hai.']] },
  { name: 'uh mid sentence (English)', turns: [[0, 'The biggest mistake people make is {F uh} they stop their SIP when the market falls.']] },
  { name: 'aaa hesitation Hindi', turns: [[1, 'Mere hisaab se {F aaa} |0.25| sabse important cheez hai discipline.']] },
  { name: 'hmm thinking', turns: [[1, '{F Hmm,} |0.3| yeh thoda tricky question hai, but main answer deta hoon.']] },
  { name: 'Devanagari filler', turns: [[1, 'देखिए {F उम्म} |0.3| मार्केट में हमेशा उतार चढ़ाव रहता है।']] },
  { name: 'stand-alone matlab', turns: [[1, 'Aapko emergency fund rakhna chahiye, |0.25| {D matlab,} |0.25| kam se kam chhe mahine ka kharcha.']] },
  { name: 'you know, as filler', turns: [[0, 'And the thing is, |0.2| {D you know,} |0.25| nobody teaches this in school.']] },
  { name: 'trap: matlab as a word', turns: [[1, 'Iska {K matlab} hai ki aapko jaldi start karna chahiye.']] },
  { name: 'trap: like as a verb', turns: [[0, 'I really {K like} this idea of paying yourself first.']] },
  { name: 'trap: aa as come', turns: [[0, 'Aap is baar studio {K aa} jao, phir detail mein baat karenge.']] },
  { name: 'trap: do you know the answer', turns: [[0, 'Do {K you know} the answer to this one?']] },
  { name: 'trap: hum = we', turns: [[0, 'Aaj {K hum} baat karenge insurance ke baare mein.']] },

  // ---------- words said twice ----------
  { name: 'main main stumble', turns: [[1, 'Toh {R main} main aapko ek example deta hoon.']] },
  { name: 'I I think', turns: [[0, 'Honestly {R I} I think everyone should start with an index fund.']] },
  { name: 'the the', turns: [[0, 'This is {R the} the most common question we get.']] },
  { name: 'two-word restart', turns: [[1, 'Agar aap {R ek din} ek din bhi miss karte ho toh compounding toot jaati hai.']] },
  { name: 'trap: bahut bahut', turns: [[0, 'Aapka {K bahut bahut} shukriya aaj aane ke liye.']] },
  { name: 'trap: very very', turns: [[1, 'This is {K very very} important for beginners.']] },
  { name: 'trap: dheere dheere', turns: [[1, 'Paisa {K dheere dheere} badhta hai, ek din mein nahi.']] },
  { name: 'trap: haan haan', turns: [[1, '{K Haan haan,} bilkul sahi baat hai.']] },
  { name: 'trap: no no no', turns: [[1, '{K No no no,} that is a myth.']] },

  // ---------- false starts ----------
  { name: 'false start then full line', turns: [[0, '{S Jo log abhi} |0.5| jo log abhi kamaana start kar rahe hain, unke liye yeh episode hai.']] },
  { name: 'English false start', turns: [[1, '{S The reason why} |0.6| the reason why most traders lose money is overconfidence.']] },
  { name: 'cut-off word false start', turns: [[1, '{S Mera pehla invest-} |0.5| mera pehla investment ek ELSS fund tha.']] },
  { name: 'in-breath restart', turns: [[0, '{S so the main} so the main thing to remember is diversification.']] },
  { name: 'trap: one-word answer then line', turns: [[0, 'Sabse zaroori cheez kya hai?'], [1, '{K Consistency.} |0.6| Consistency hi sab kuch hai investing mein.']] },

  // ---------- retakes ----------
  { name: 'full retake after a stumble', turns: [[0, '{T Aaj humare saath hain ek aise guest jo das saal se} |0.4| {A arre ruko, ek baar phir se.} |0.8| Aaj humare saath hain ek aise guest jo das saal se stock market mein hain.']] },
  { name: 'English retake', turns: [[1, '{T When I started my career I had no idea about money,} |0.9| when I started my career, I honestly had no idea about money.']] },
  { name: 'retake, sorry aside', turns: [[1, '{T Mutual funds ka sabse bada fayda hai ki} |0.5| {A sorry, let me say that again.} |0.9| Mutual funds ka sabse bada fayda hai professional management.']] },
  { name: 'three takes, last kept', turns: [[0, '{T Is video mein hum dekhenge} |0.7| {T is video mein hum dekhenge ki tax kaise} |0.8| is video mein hum dekhenge ki tax kaise bachaya jaata hai.']] },
  { name: 'trap: a line and its opposite', turns: [[1, '{K AI aapki job nahi lega.} |0.7| Jo insaan AI use karta hai, woh aapki job lega.']] },
  { name: 'trap: build-up', turns: [[1, '{K Maine try kiya.} |0.6| {K Maine phir se try kiya.} |0.6| Teesri baar mein jaake kaam bana.']] },
  { name: 'trap: guest echoes the question', turns: [[0, 'Aapka sabse bada financial mistake kya tha?'], [1, '{K Sabse bada financial mistake tha} ki maine insurance ko investment samjha.']] },
  { name: 'trap: agreement repeats the line', turns: [[1, 'Market ko time karna impossible hai.'], [0, '{K Haan bilkul, market ko time karna impossible hai.}']] },
  { name: 'trap: list of points', turns: [[1, '{K Pehla point hai emergency fund.} |0.7| {K Doosra point hai health insurance.} |0.7| Teesra point hai term insurance.']] },
  { name: 'trap: refrain for effect', turns: [[0, '{K Start early.} |0.8| Bas yahi ek rule hai. |0.8| Start early.']] },
];

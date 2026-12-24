// Understands simple requests without the AI.
const DAY=864e5;
export const at=(d,h,m=0)=>{const x=new Date();x.setHours(h,m,0,0);x.setDate(x.getDate()+d);return +x};
const WD=['sunday','monday','tuesday','wednesday','thursday','friday','saturday'],MO='jan feb mar apr may jun jul aug sep oct nov dec'.split(' ');
/** Reads dates and times out of a message, in this device's time zone. `time` is the default clock time. */
export function parse(s,clock='09:00'){
 let day=null,time=null,abs=null,m;const cut=r=>{m=s.match(r);if(m)s=s.replace(m[0],' ');return m};
 if(cut(/\bin (an?|\d+) (minute|min|hour|day|week)s?\b/i)){const n=/^a/i.test(m[1])?1:+m[1],u=m[2].toLowerCase();if(u=='day'||u=='week')day=n*(u=='week'?7:1);else abs=Date.now()+n*(u=='hour'?36e5:6e4)}
 if(cut(/\b(?:(?:on|by) )?(?:the )?(\d{1,2})(?:st|nd|rd|th)? (?:of )?(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\b/i)){const x=new Date();x.setHours(12,0,0,0);x.setMonth(MO.indexOf(m[2].toLowerCase()),+m[1]);if(x<at(0,0))x.setFullYear(x.getFullYear()+1);day=Math.round((x-at(0,12))/DAY)}
 else if(cut(/\b(?:by )?tomorrow(?!['’]s)\b/i))day=1;
 else if(cut(/\btonight(?!['’]s)\b/i)){day=0;time=[20,0]}
 else if(cut(/\b(?:by )?today(?!['’]s)\b/i))day=0;
 else if(cut(/\b(?:(?:on|by|this|next) )?(sun|mon|tues|wednes|thurs|fri|satur)day(?!['’]s)\b/i))day=(WD.indexOf(m[1].toLowerCase()+'day')-new Date().getDay()+7)%7||7;
 if(cut(/\b(?:at |by )?(\d{1,2})(?:[:.](\d{2}))?\s?(am|pm)\b/i)||cut(/\b(?:at )?(\d{1,2}):(\d{2})\b/)||cut(/\bat (\d{1,2})\b/i)){let h=+m[1];const ap=(m[3]||'').toLowerCase();if(ap=='pm'&&h<12)h+=12;if(ap=='am'&&h==12)h=0;if(!ap&&!m[2]&&h>0&&h<8)h+=12;if(h<24&&+(m[2]||0)<60)time=[h,+(m[2]||0)]}
 let t=abs;if(t==null&&(day!=null||time)){const[h,q]=time||clock.split(':').map(Number);t=at(day??0,h,q);if(t<=Date.now()&&day==null)t=at(1,h,q);else if(t<=Date.now()&&day===0&&!time)t=Date.now()+36e5}
 return{t,day,time,abs,rest:s.replace(/\s+/g,' ').replace(/^[\s:,.\-]+|[\s:,\-]+$/g,'')};
}
export const CMD=/^(?:please |can you |hey,? )*(?:take (?:a )?note(?: of| that| to)?|make a note(?: of| that| to)?|note(?: down| that| to)?|remember(?: that| to)?|don['’]?t let me forget(?: to| about)?|remind me(?: to| about| that)?|add|write down)\b[\s:,\-]*/i,TAIL=/[\s,.;\-]+(?:please )?(?:take (?:a )?note(?: of (?:it|this|that))?|note (?:it|this|that)(?: down)?|remind me|remember (?:it|this|that))(?: please)?[.!]?$/i;
export const cap=s=>s.charAt(0).toUpperCase()+s.slice(1);

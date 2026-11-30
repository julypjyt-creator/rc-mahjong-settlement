/**
 * 签运数据 — 参考传统求签吉凶分布，均衡吉凶比例
 * 共 135 支签 + 3 支隐藏款 = 138 种
 * 吉凶种类对称：大吉13 | 中吉22 | 小吉19 | 平27 | 小凶19 | 中凶22 | 大凶13
 * 权重分布（吉凶对称）：
 *   大吉 8%  | 中吉 14% | 小吉 16% | 平 24%
 *   小凶 16% | 中凶 14% | 大凶 8%
 *   吉 38% : 平 24% : 凶 38%
 *
 * 每条字段：
 *   level: 等级
 *   title: 签题
 *   verse: 签文（两句）
 *   revelation: 启示（一句话）
 */

var FORTUNES = [
  // ===== 大吉 (13支) =====
  { level: '大吉', title: '紫气东来', verse: '紫气东来祥瑞临，万事如意福满门', revelation: '今日牌运极佳，果断出击必有收获' },
  { level: '大吉', title: '鹏程万里', verse: '大鹏一日同风起，扶摇直上九万里', revelation: '气势如虹，连庄有望' },
  { level: '大吉', title: '金榜题名', verse: '春风得意马蹄疾，一日看尽长安花', revelation: '今日宜攻，牌势顺风顺水' },
  { level: '大吉', title: '龙腾九霄', verse: '飞龙在天利见大人，乘时变化天下治', revelation: '手气爆棚，大牌自来' },
  { level: '大吉', title: '旭日东升', verse: '旭日东升照四方，光明前途无限量', revelation: '开局即利，保持节奏稳步推进' },
  { level: '大吉', title: '万木逢春', verse: '枯木逢春犹再发，花开满枝果满园', revelation: '逆势翻盘之兆，落后不必慌' },
  { level: '大吉', title: '凤鸣朝阳', verse: '凤鸣朝阳声九天，祥瑞降临福泽绵', revelation: '今日有贵人助，暗中放铳有人接' },
  { level: '大吉', title: '锦绣前程', verse: '前程似锦路宽畅，步步高升事事成', revelation: '稳中求胜，每局都有进账' },
  { level: '大吉', title: '珠圆玉润', verse: '珠圆玉润光华现，圆满如意事事顺', revelation: '牌型整齐，听牌即来' },
  { level: '大吉', title: '一帆风顺', verse: '一帆风顺达彼岸，万里长风送行舟', revelation: '顺风局，少放炮多自摸' },
  { level: '大吉', title: '花开富贵', verse: '牡丹花开富贵来，满堂喜气笑颜开', revelation: '今日宜做大牌，役满可期' },
  { level: '大吉', title: '青云直上', verse: '青云直上九重天，平步青云事事顺', revelation: '连续和牌不在话下' },
  { level: '大吉', title: '日丽中天', verse: '日丽中天照万方，光明正大前途远', revelation: '正大光明防守也能赢' },

  // ===== 中吉 (22支) =====
  { level: '中吉', title: '渐入佳境', verse: '渐入佳境日渐好，稳步前行莫心急', revelation: '开局平淡，中后盘发力' },
  { level: '中吉', title: '秋收冬藏', verse: '春华秋实终有报，辛勤耕耘收获丰', revelation: '耐心打牌，终有回报' },
  { level: '中吉', title: '良缘天定', verse: '有缘千里来相会，无缘对面不相逢', revelation: '今日配牌缘分好，不必强求' },
  { level: '中吉', title: '柳暗花明', verse: '山重水复疑无路，柳暗花明又一村', revelation: '看似绝路实有转机，别轻易弃和' },
  { level: '中吉', title: '稳如泰山', verse: '泰山崩前色不变，稳健行事事自成', revelation: '稳守阵地，不和也不放炮' },
  { level: '中吉', title: '月明星稀', verse: '月明星稀照前程，方向明确步履轻', revelation: '牌路清晰，按牌效打即可' },
  { level: '中吉', title: '水到渠成', verse: '水到渠成自然事，不强求来自有成', revelation: '不必硬做，顺其自然即好牌' },
  { level: '中吉', title: '春风得意', verse: '春风得意花满枝，心情舒畅事事顺', revelation: '心态好牌技自然发挥好' },
  { level: '中吉', title: '拨云见日', verse: '拨云见日光华现，阴霾散去前程明', revelation: '前几局不顺，之后会好转' },
  { level: '中吉', title: '步步高升', verse: '步步高升节节高，不断前进事有成', revelation: '每局得分递增，越打越好' },
  { level: '中吉', title: '厚积薄发', verse: '厚积薄发蕴力量，时机一到自腾飞', revelation: '前期积攒牌效，后盘爆发' },
  { level: '中吉', title: '竹报平安', verse: '竹报平安岁岁好，稳健安宁福自来', revelation: '安全牌也有一番收获' },
  { level: '中吉', title: '鱼跃龙门', verse: '鱼跃龙门化真龙，一朝腾达万事兴', revelation: '有一把大牌翻盘的机会' },
  { level: '中吉', title: '瑞气盈门', verse: '瑞气盈门福满堂，喜气洋洋事事顺', revelation: '今日牌桌气氛好，和牌轻松' },
  { level: '中吉', title: '天赐良机', verse: '天赐良机莫错过，抓住时机事自成', revelation: '有人放炮别犹豫，果断和牌' },
  { level: '中吉', title: '绿柳成荫', verse: '绿柳成荫遮烈日，清凉自在福自来', revelation: '防守得当，自在打牌' },
  { level: '中吉', title: '玉成大事', verse: '玉不琢不成器，人不经事不成才', revelation: '经历几局磨砺后会有好牌' },
  { level: '中吉', title: '旭日初升', verse: '旭日初升光渐显，前程慢慢变明朗', revelation: '开局一般，逐渐转好' },
  { level: '中吉', title: '春风化雨', verse: '春风化雨润万物，温和之力最持久', revelation: '温和打法今日最有效' },
  { level: '中吉', title: '丹凤朝阳', verse: '丹凤朝阳鸣九天，光明正大福泽绵', revelation: '正门听牌，光明磊落' },
  { level: '中吉', title: '江上清风', verse: '江上清风徐徐来，心静自然万事顺', revelation: '心静打牌，自然顺遂' },
  { level: '中吉', title: '芝兰玉树', verse: '芝兰玉树生庭阶，优良品质自发光', revelation: '牌型好，字牌少自然顺' },

  // ===== 小吉 (19支) =====
  { level: '小吉', title: '静待时机', verse: '静待时机莫急躁，好运自来福不远', revelation: '不要急着进攻，等待机会' },
  { level: '小吉', title: '微风吹柳', verse: '微风吹柳轻轻摇，小有波澜终无碍', revelation: '小有起伏，总体无碍' },
  { level: '小吉', title: '晨露润草', verse: '晨露润草生机显，细微之处见真情', revelation: '小和也是和，积少成多' },
  { level: '小吉', title: '小有收获', verse: '小有收获不必贪，知足常乐福绵长', revelation: '小赢即止，别贪大牌' },
  { level: '小吉', title: '云开雾散', verse: '云开雾散见青天，小有曲折终逢明', revelation: '短暂困惑后牌路渐明' },
  { level: '小吉', title: '温故知新', verse: '温故知新有启示，旧中求新自出奇', revelation: '回顾牌谱，找到突破口' },
  { level: '小吉', title: '勤能补拙', verse: '勤能补拙是良训，一分辛苦一分才', revelation: '多算牌效，勤能补运' },
  { level: '小吉', title: '细水长流', verse: '细水长流不断流，积少成多终有富', revelation: '每局小和，累积可观' },
  { level: '小吉', title: '宁静致远', verse: '宁静致远心不乱，沉稳行事路更长', revelation: '别被别家节奏带乱' },
  { level: '小吉', title: '蓄势待发', verse: '蓄势待发时机到，一鼓作气事可成', revelation: '先守后攻，时机到了就上' },
  { level: '小吉', title: '兰花开时', verse: '兰花开时香满园，不争不抢自芬芳', revelation: '不争大牌，小和也香' },
  { level: '小吉', title: '明月清风', verse: '明月清风自在心，不急不躁路更长', revelation: '心态平和，牌自然打得好' },
  { level: '小吉', title: '冬日暖阳', verse: '冬日暖阳照大地，虽不热烈也温馨', revelation: '不算大好，但也不差' },
  { level: '小吉', title: '小树新芽', verse: '小树新芽生机显，成长之路慢慢来', revelation: '牌技在长进，慢慢来' },
  { level: '小吉', title: '清泉石上', verse: '清泉石上流不息，源远流长福自来', revelation: '稳健流水打法，持续有收益' },
  { level: '小吉', title: '燕子归巢', verse: '燕子归巢方向明，回家之路自安稳', revelation: '听牌就听熟张，回归安全' },
  { level: '小吉', title: '霜叶红于', verse: '霜叶红于二月花，晚来更好莫心急', revelation: '后半盘运势更佳' },
  { level: '小吉', title: '渔舟唱晚', verse: '渔舟唱晚归家去，满载而归虽不多', revelation: '小有收获，满意收场' },
  { level: '小吉', title: '茶香半盏', verse: '茶香半盏品人生，苦尽甘来味更浓', revelation: '先苦后甜，末盘有戏' },

  // ===== 平 (27支) =====
  { level: '平', title: '平淡是真', verse: '平淡是真不虚言，平凡日子也有福', revelation: '今日牌运平平，不亏不赚' },
  { level: '平', title: '守常不变', verse: '守常不变是正道，不急不躁稳中行', revelation: '按常规打，不出奇招' },
  { level: '平', title: '中庸之道', verse: '中庸之道不偏倚，不过不及事事顺', revelation: '攻守平衡，不过分进攻' },
  { level: '平', title: '云淡风轻', verse: '云淡风轻天际远，不以物喜不以悲', revelation: '输赢都看淡，心态最重要' },
  { level: '平', title: '波澜不惊', verse: '波澜不惊水平静，无风无浪也安然', revelation: '没有大牌也没有大失' },
  { level: '平', title: '四平八稳', verse: '四平八稳行路正，不偏不倚自安然', revelation: '安稳打法，不冒险' },
  { level: '平', title: '秋水长天', verse: '秋水共长天一色，广阔胸怀事事平', revelation: '格局要大，一局输赢不算啥' },
  { level: '平', title: '静水流深', verse: '静水流深不可测，表面平静内有料', revelation: '看似平淡，暗藏机会' },
  { level: '平', title: '无风不起', verse: '无风不起浪自平，安守本分事自成', revelation: '不主动挑事，守好自家' },
  { level: '平', title: '安步当车', verse: '安步当车行得稳，不急不赶也到达', revelation: '慢打慢来，终能到头' },
  { level: '平', title: '素昧平生', verse: '素昧平生亦逢缘，平淡相遇也有意', revelation: '今天可能遇到不熟悉的对手' },
  { level: '平', title: '日中则昃', verse: '日中则昃月盈亏，盛极而衰是常理', revelation: '好运到头就收手，别贪' },
  { level: '平', title: '物极必反', verse: '物极必反是常理，乐极生悲要警惕', revelation: '连和几把后注意防守' },
  { level: '平', title: '塞翁失马', verse: '塞翁失马焉知福，得失之间自有天', revelation: '放了个炮也许是好事' },
  { level: '平', title: '平常心是', verse: '平常心是道自然，不执不着事自顺', revelation: '平常心打牌，别想太多' },
  { level: '平', title: '一蓑烟雨', verse: '一蓑烟雨任平生，也无风雨也无晴', revelation: '不管输赢，坦然面对' },
  { level: '平', title: '半杯水满', verse: '半杯水满半杯空，看你怎么去想它', revelation: '角度不同，输赢感受不同' },
  { level: '平', title: '春去秋来', verse: '春去秋来四季转，顺其自然福自来', revelation: '运势有起有落，平常心' },
  { level: '平', title: '潮起潮落', verse: '潮起潮落自有时，不急不躁等风来', revelation: '运势像潮水，等等就来' },
  { level: '平', title: '流水不腐', verse: '流水不腐户枢不蠹，动起来才有生机', revelation: '别死守一型，灵活变通' },
  { level: '平', title: '月有圆缺', verse: '月有圆缺人有福，不完美也是常态', revelation: '牌型不完美也能打' },
  { level: '平', title: '草木一秋', verse: '草木一秋人生一世，珍惜当下莫比较', revelation: '别和别家比，打好自己的' },
  { level: '平', title: '行云流水', verse: '行云流水无定势，随心所欲自自如', revelation: '不拘泥牌型，灵活应对' },
  { level: '平', title: '石上清泉', verse: '石上清泉流不急，缓而有度终到海', revelation: '不急不慢，终有结果' },
  { level: '平', title: '远山近水', verse: '远山近水皆风景，换个角度大不同', revelation: '换个思路打牌有奇效' },
  { level: '平', title: '一叶知秋', verse: '一叶知秋见微知著，细节之中有端倪', revelation: '注意别家弃牌细节' },
  { level: '平', title: '风过无痕', verse: '风过无痕雁不留，过去了就放下它', revelation: '上一局输了就忘掉，下一局重新来' },

  // ===== 小凶 (19支) =====
  { level: '小凶', title: '贪多嚼不烂', verse: '贪多嚼不烂反受累，适可而止是良策', revelation: '别贪大牌，小和即安' },
  { level: '小凶', title: '急功近利', verse: '急功近利反误事，稳扎稳打才是真', revelation: '别急着进攻，容易被反杀' },
  { level: '小凶', title: '夜郎自大', verse: '夜郎自大不知深，轻敌必有后患来', revelation: '别小看对手，认真打每一局' },
  { level: '小凶', title: '杯弓蛇影', verse: '杯弓蛇影自惊扰，疑心太重反误事', revelation: '别过度防守，该攻则攻' },
  { level: '小凶', title: '刻舟求剑', verse: '刻舟求剑不知变，死守旧法必失误', revelation: '别死守一种打法，要变通' },
  { level: '小凶', title: '缘木求鱼', verse: '缘木求鱼方向错，方法不对白费力', revelation: '牌路不对就换方向，别硬来' },
  { level: '小凶', title: '掩耳盗铃', verse: '掩耳盗铃自欺人，不看危险不代表没有', revelation: '注意别家牌势，别装看不见' },
  { level: '小凶', title: '螳臂当车', verse: '螳臂当车不自量，量力而行是正道', revelation: '别和牌势正旺的人硬碰硬' },
  { level: '小凶', title: '画蛇添足', verse: '画蛇添足多此一举，过犹不及反成败', revelation: '听牌就好，别画蛇添足' },
  { level: '小凶', title: '邯郸学步', verse: '邯郸学步失本步，模仿他人忘自己', revelation: '别模仿别人打法，用自己的节奏' },
  { level: '小凶', title: '拔苗助长', verse: '拔苗助长欲速反慢，急于求成事不成', revelation: '别急着做牌，顺其自然' },
  { level: '小凶', title: '井底之蛙', verse: '井底之蛙目光浅，只见眼前忘远方', revelation: '别只看自己手牌，注意全局' },
  { level: '小凶', title: '对牛弹琴', verse: '对牛弹琴白费心，不看对象事难成', revelation: '别对不听的对手做陷阱' },
  { level: '小凶', title: '一叶障目', verse: '一叶障目不见山，局部迷惑误全局', revelation: '别被一张牌迷惑了判断' },
  { level: '小凶', title: '舍近求远', verse: '舍近求远路途远，近处有路偏不走', revelation: '别忽略手边的机会' },
  { level: '小凶', title: '画地自限', verse: '画地自限不出圈，自我设限难有进', revelation: '别太保守，偶尔也要大胆' },
  { level: '小凶', title: '盲人瞎马', verse: '盲人瞎马临深渊，危险在前不自知', revelation: '今日对牌局判断不清，小心行路' },
  { level: '小凶', title: '抛砖引玉', verse: '抛砖引玉本好意，奈何玉不来自引砖', revelation: '今日做陷阱可能反被利用' },
  { level: '小凶', title: '张冠李戴', verse: '张冠李戴错配对，张三帽子李四戴', revelation: '别把牌型搞混，仔细看牌' },

  // ===== 中凶 (22支) =====
  { level: '中凶', title: '暗箭难防', verse: '明枪易躲暗箭难防，小心暗处有埋伏', revelation: '今日放炮风险高，多注意筋牌' },
  { level: '中凶', title: '骑虎难下', verse: '骑虎难下进退难，早知如此莫上山', revelation: '别做进退两难的牌型' },
  { level: '中凶', title: '釜底抽薪', verse: '釜底抽薪根基动，大势已去难挽回', revelation: '牌势不好时果断弃和' },
  { level: '中凶', title: '雪上加霜', verse: '雪上加霜寒更寒，祸不单行要警惕', revelation: '连输时别硬撑，休息一下' },
  { level: '中凶', title: '四面楚歌', verse: '四面楚歌无退路，困局之中难脱身', revelation: '别让自己陷入被三家围攻的局面' },
  { level: '中凶', title: '饮鸩止渴', verse: '饮鸩止渴一时爽，后果严重悔不及', revelation: '别为了和牌冒险放炮' },
  { level: '中凶', title: '前狼后虎', verse: '前有狼后有虎，进退两难谨慎行', revelation: '上下家都危险时保守打' },
  { level: '中凶', title: '水中捞月', verse: '水中捞月一场空，不切实际白费力', revelation: '别做不实际的牌型期望' },
  { level: '中凶', title: '走火入魔', verse: '走火入魔失本心，太过执着反受困', revelation: '别太执着某一种牌型' },
  { level: '中凶', title: '覆巢之下', verse: '覆巢之下无完卵，大势已去难保全', revelation: '今日防守也难逃放炮' },
  { level: '中凶', title: '龙游浅水', verse: '龙游浅水遭虾戏，虎落平阳被犬欺', revelation: '牌好也打不出优势' },
  { level: '中凶', title: '强弩之末', verse: '强弩之末力不穿，后劲不足难持久', revelation: '前几局还行，后盘乏力' },
  { level: '中凶', title: '瓮中之鳖', verse: '瓮中之鳖无处逃，困局已定难翻身', revelation: '被牌型困住，难有作为' },
  { level: '中凶', title: '羊入虎口', verse: '羊入虎口凶多吉少，不自量力必遭殃', revelation: '今日不宜与强手对决' },
  { level: '中凶', title: '风雨飘摇', verse: '风雨飘摇根基浅，随时倾覆难安稳', revelation: '牌局动荡，随时可能崩盘' },
  { level: '中凶', title: '盲人摸象', verse: '盲人摸象不见全，片面判断必失误', revelation: '今日判断力下降，多看少动' },
  { level: '中凶', title: '抱薪救火', verse: '抱薪救火火更烈，方法不对事更糟', revelation: '今日越打越差，别硬撑' },
  { level: '中凶', title: '唇亡齿寒', verse: '唇亡齿寒相依存，一家倒下波及邻', revelation: '别家放炮可能连累你的节奏' },
  { level: '中凶', title: '黔驴技穷', verse: '黔驴技穷无计施，本领用尽难翻身', revelation: '牌技已尽，今日难有突破' },
  { level: '中凶', title: '舍本逐末', verse: '舍本逐末方向错，丢了西瓜捡芝麻', revelation: '别为了小牌丢了大局' },
  { level: '中凶', title: '削足适履', verse: '削足适履不知变，委屈自己反受苦', revelation: '别为了固定牌型勉强自己' },
  { level: '中凶', title: '火中取栗', verse: '火中取栗烫伤手，为他人做嫁衣裳', revelation: '别替别人冒险，得不偿失' },

  // ===== 大凶 (13支) =====
  { level: '大凶', title: '乐极生悲', verse: '乐极生悲福转祸，得意之时莫忘形', revelation: '连和后切忌大意，大牌后最易放炮' },
  { level: '大凶', title: '满招损谦', verse: '满招损谦受益，骄傲自满必有失', revelation: '今日忌贪功冒进，低调为上' },
  { level: '大凶', title: '覆水难收', verse: '覆水难收事已成，后悔莫及空悲伤', revelation: '放炮后别纠结，调整心态最重要' },
  { level: '大凶', title: '黄粱一梦', verse: '黄粱一梦醒来空，美事不成反受累', revelation: '大牌别做太早，听牌前可能被人截和' },
  { level: '大凶', title: '兵败如山', verse: '兵败如山倒难止，一着不慎满盘输', revelation: '今日宜守不宜攻，少输为赢' },
  { level: '大凶', title: '祸不单行', verse: '祸不单行福无双，坏事成双要警惕', revelation: '连输时别想着下一把就能翻' },
  { level: '大凶', title: '城门失火', verse: '城门失火殃池鱼，无辜受累难脱身', revelation: '今日可能被别人的牌局波及' },
  { level: '大凶', title: '作茧自缚', verse: '作茧自缚困自身，聪明反被聪明误', revelation: '别设太多陷阱，最后困的是自己' },
  { level: '大凶', title: '玩火自焚', verse: '玩火自焚终受害，冒险太过必遭殃', revelation: '今日忌做危险牌型' },
  { level: '大凶', title: '泥牛入海', verse: '泥牛入海无消息，一去不回空等待', revelation: '今日听牌难和，等什么不来什么' },
  { level: '大凶', title: '日薄西山', verse: '日薄西山气息微，大势已去难回天', revelation: '今日运势衰退，早收手为妙' },
  { level: '大凶', title: '回光返照', verse: '回光返照一时明，虚假繁荣终成空', revelation: '偶尔一把好牌别当真' },
  { level: '大凶', title: '飞蛾扑火', verse: '飞蛾扑火不自知，明知危险偏要行', revelation: '明知牌势不利还硬冲，今日必败' }
];

// 强欲之壶：标题与额外抽签次数（drawFortune / 前端共用同一常量，改名只改这里）
var GREED_POT = {
  TITLE: '强欲之壶',
  EXTRA_DRAWS: 2
};

// 吉凶等级权重（用于随机抽签）— 吉凶对称
var LEVEL_WEIGHTS = {
  '大吉': 8,
  '中吉': 14,
  '小吉': 16,
  '平': 24,
  '小凶': 16,
  '中凶': 14,
  '大凶': 8
};

// 等级对应的 emoji 和颜色
var LEVEL_META = {
  '大吉': { emoji: '🌟', color: '#e74c3c' },
  '中吉': { emoji: '⭐', color: '#e67e22' },
  '小吉': { emoji: '✨', color: '#f1c40f' },
  '平':   { emoji: '☁️', color: '#95a5a6' },
  '小凶': { emoji: '🌧️', color: '#3498db' },
  '中凶': { emoji: '⚡', color: '#9b59b6' },
  '大凶': { emoji: '💀', color: '#2c3e50' }
};

/**
 * 随机抽签（按权重分配等级，再从该等级中随机选一支）
 */
function drawRandom() {
  // 1. 按权重选等级
  var totalWeight = 0;
  var levels = Object.keys(LEVEL_WEIGHTS);
  for (var i = 0; i < levels.length; i++) {
    totalWeight += LEVEL_WEIGHTS[levels[i]];
  }
  var r = Math.random() * totalWeight;
  var selectedLevel = levels[0];
  var acc = 0;
  for (var j = 0; j < levels.length; j++) {
    acc += LEVEL_WEIGHTS[levels[j]];
    if (r < acc) {
      selectedLevel = levels[j];
      break;
    }
  }
  // 2. 从该等级中随机选一支
  var pool = FORTUNES.filter(function (f) { return f.level === selectedLevel });
  var idx = Math.floor(Math.random() * pool.length);
  return pool[idx];
}

module.exports = {
  FORTUNES: FORTUNES,
  LEVEL_WEIGHTS: LEVEL_WEIGHTS,
  LEVEL_META: LEVEL_META,
  GREED_POT: GREED_POT,
  drawRandom: drawRandom
};

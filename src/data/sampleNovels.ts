import type { GlossaryEntry, Novel } from '../types/xianxia';

export const INITIAL_GLOSSARY: GlossaryEntry[] = [
  { id: 'g-1', hanzi: '筑基', vietnamese: 'Trúc Cơ', category: 'Cảnh Giới' },
  { id: 'g-2', hanzi: '金丹', vietnamese: 'Kim Đan', category: 'Cảnh Giới' },
  { id: 'g-3', hanzi: '元婴', vietnamese: 'Nguyên Anh', category: 'Cảnh Giới' },
  { id: 'g-4', hanzi: '炼气', vietnamese: 'Luyện Khí', category: 'Cảnh Giới' },
  { id: 'g-5', hanzi: '灵气', vietnamese: 'linh khí', category: 'Khác' },
  { id: 'g-6', hanzi: '灵石', vietnamese: 'linh thạch', category: 'Khác' },
  { id: 'g-7', hanzi: '青云宗', vietnamese: 'Thanh Vân Tông', category: 'Tông Môn' },
  { id: 'g-8', hanzi: '长老', vietnamese: 'trưởng lão', category: 'Nhân Vật' },
  { id: 'g-9', hanzi: '师兄', vietnamese: 'sư huynh', category: 'Nhân Vật' },
  { id: 'g-10', hanzi: '剑意', vietnamese: 'kiếm ý', category: 'Công Pháp' },
  { id: 'g-11', hanzi: '林尘', vietnamese: 'Lâm Trần', category: 'Nhân Vật' },
  { id: 'g-12', hanzi: '白莲', vietnamese: 'Bạch Liên', category: 'Khác' },
];

export const SAMPLE_NOVELS: Novel[] = [
  {
    id: 'novel-thanh-van',
    title: 'Thanh Vân Kiếm Lục',
    chineseTitle: '青云剑录',
    author: 'Mặc Sơn Đạo Nhân',
    realmTag: 'Kiếm Tu · Cổ Điển',
    synopsis:
      'Thiếu niên Lâm Trần mang theo tàn kiếm vô danh bước lên Thanh Vân Sơn, từ tầng mây mờ mịt nơi ngoại môn dần ngộ ra Thái Sơ Kiếm Ý, phá toái hư không.',
    coverImage: '/src/assets/images/xianxia_cover_sword_1796911044751.jpg',
    updatedAt: Date.now() - 3600_000,
    chapters: [
      {
        id: 'tv-ch-1',
        number: 1,
        title: 'Chương 1: Vấn Đạo Thanh Vân Sơn',
        updatedAt: Date.now() - 3600_000,
        rawText: `暮色沉沉，青云山巅云海翻涌。
林尘立于断崖之前，手中握着一柄锈迹斑斑的铁剑。山风吹动他单薄的青衫，袖口早已被霜雪浸润。
“林尘，以你区区炼气三层的修为，也想踏入内门？”身后传来一声冷笑，说话的是外门执事王师兄。
林尘并未回头，只是静静感应着天地间稀薄的灵气。三年前他跌落筑基之境，丹田受损，旁人只道他废了，却不知他识海深处正温养着一缕古老剑意。
“长老曾言，问剑不在修为高低，而在道心是否澄明。”林尘缓缓转过身，眸中寒光一闪。
话音未落，远方钟鸣九响，青云宗千年一度的试剑大典，终究还是拉开了帷幕。`,
        translatedText: `Hoàng hôn buông xuống trầm mặc, trên đỉnh Thanh Vân Sơn biển mây cuồn cuộn dậy sóng.

Lâm Trần đứng bên vách đá dựng đứng, trong tay nắm chặt một thanh thiết kiếm phủ đầy vết gỉ sét. Gió núi thổi lay động vạt thanh sam mỏng manh, ống tay áo từ lâu đã thấm đẫm sương tuyết lạnh buốt.

「Lâm Trần, chỉ với tu vi 炼气 tầng ba nhỏ nhoi của ngươi, mà cũng vọng tưởng bước chân vào nội môn sao?」 Phía sau vang lên một tiếng cười lạnh nhạt, kẻ lên tiếng chính là chấp sự ngoại môn Vương 师兄.

Lâm Trần chẳng hề ngoái đầu, chỉ lặng lẽ cảm nhận từng tia 灵气 mỏng manh đang lưu chuyển giữa đất trời. Ba năm trước, hắn từng rơi khỏi cảnh giới Trúc Cơ (筑基 - giai đoạn đặt nền móng tu tiên), đan điền rạn vỡ. Người đời đều cho rằng hắn đã thành phế nhân, nào hay sâu trong thức hải của hắn đang âm thầm uẩn dưỡng một luồng 剑意 cổ xưa.

「长老 từng nói, vấn kiếm không nằm ở tu vi cao thấp, mà cốt ở đạo tâm có đủ trong sáng hay không。」 Lâm Trần chậm rãi xoay người, trong đáy mắt thoáng hiện tia hàn quang sắc lạnh.

Lời vừa dứt, từ phương xa vang lên chín hồi chuông ngân dài, đại điển Thí Kiếm nghìn năm có một của 青云宗 rốt cuộc cũng đã chính thức khai mở, cuốn theo bao 恩怨 của một thời đại mới.`,
      },
      {
        id: 'tv-ch-2',
        number: 2,
        title: 'Chương 2: Tàn Hồn Cổ Kiếm',
        updatedAt: Date.now() - 7200_000,
        rawText: `夜半三更，思过崖上万籁俱寂。
林尘盘膝坐于青石之上，体内真元沿着一条极为隐晦的经脉缓缓流转。
忽然，掌心那柄古剑微微震颤，发出一声几不可闻的龙吟。一缕青烟自剑脊升起，化作一位白衣老者的虚影。
“三百年了，终于有人能以凡躯引动太初剑意。”老者微微颔首，目光穿透夜色，仿佛望见了九天之外的星辰。`,
        translatedText: `Canh ba nửa đêm, trên Tư Quá Nhai vạn vật chìm vào tĩnh mịch tuyệt đối.

Lâm Trần khoanh chân ngồi trên phiến thanh thạch, chân nguyên (真元 - linh lực tinh thuần) trong cơ thể thuận theo một đường kinh mạch vô cùng ẩn mật mà chậm rãi vận chuyển từng chu thiên.

Chợt nhiên, thanh cổ kiếm trong lòng bàn tay khẽ rung lên bần bật, phát ra một tiếng long ngâm nhỏ đến mức khó lòng nghe thấy. Một làn khói xanh nhạt từ sống kiếm lặng lẽ bốc lên, ngưng tụ thành hư ảnh một vị lão giả áo trắng.

“Đã ba trăm năm trôi qua, rốt cuộc cũng có người dùng thân phàm thai dẫn động được 太初剑意.” Lão giả khẽ gật đầu, ánh mắt xuyên thấu màn đêm đặc quánh, tựa hồ đang dõi theo những vì tinh tú ngoài cửu thiên.`,
      },
      {
        id: 'tv-ch-3',
        number: 3,
        title: 'Chương 3: Luyện Khí Tầng Chín (Bản Raw chờ dịch)',
        updatedAt: Date.now() - 10800_000,
        rawText: `晨曦微露，演武场上已是人声鼎沸。
数千名青云宗弟子身着月白道袍，列阵于青玉阶前。高台之上，七位金丹长老端坐如松，气息如渊似海。
林尘缓步走上石台，目光平静地望向对面的白衣青年。那人腰佩玉剑，乃是宗门内赫赫有名的天骄，半年前便已踏入炼气九层巅峰，只差半步便可筑基。
“师弟请了。”白衣青年抱拳一礼，语气温润，袖中却已悄然凝起一道凌厉剑气。`,
        translatedText: '',
      },
    ],
  },
  {
    id: 'novel-bach-lien',
    title: 'Thương Khung Bạch Liên',
    chineseTitle: '苍穹白莲',
    author: 'Tuyết Khê Tử',
    realmTag: 'Đan Đạo · Huyền Huyễn',
    synopsis:
      'Giữa đầm Hắc Thủy băng giá ngàn năm, một đóa Tịnh Thế Bạch Liên lặng lẽ nở hoa. Nàng là đan tu lưu lạc nhân gian, dùng một lò cổ đỉnh luyện hóa hồng trần.',
    coverImage: '/src/assets/images/xianxia_cover_lotus_1796911044333.jpg',
    updatedAt: Date.now() - 86400_000,
    chapters: [
      {
        id: 'bl-ch-1',
        number: 1,
        title: 'Chương 1: Tuyết Liên Hắc Thủy Đàm',
        updatedAt: Date.now() - 86400_000,
        rawText: `黑水潭畔，雾霭沉沉，寒气刺骨。
苏晚晴轻启朱唇，吐出一口淡青色的丹火。火焰落入药鼎之中，瞬间将三株千年雪莲化作晶莹剔透的灵液。
“还差最后一味引子……”她轻声呢喃，目光落在潭心那朵缓缓绽放的白莲之上。`,
        translatedText: `Bên bờ Hắc Thủy Đàm, sương mù giăng kín đặc quánh, hàn khí buốt thấu xương tủy.

Tô Vãn Tình khẽ hé môi son, thổi ra một ngụm đan hỏa màu xanh nhạt. Ngọn lửa rơi vào trong 药鼎, trong chớp mắt liền luyện hóa ba gốc tuyết liên nghìn năm thành thứ 灵液 trong suốt tựa pha lê.

「Vẫn còn thiếu một vị dẫn tử cuối cùng……」 Nàng khẽ thì thầm, ánh mắt dừng lại trên đóa 白莲 đang chậm rãi nở rộ giữa lòng đầm sâu thẳm.`,
      },
    ],
  },
];

// ==UserScript==
// @name         RPG Thanh trạng thái
// @namespace    http://tampermonkey.net/
// @version      1.0.0
// @description  Nút nổi thanh trạng thái RPG - phong cách Brushed Metal
// @author       Niccole
// @match        */*
// @grant        none
// ==/UserScript==
import './helper-calculator.js';

!(function () {
  "use strict";

  const SCRIPT_ID = "rpg_status_bar";
  const previousScriptCleanup = window[SCRIPT_ID + "_cleanup"];
  const hostApi = new Map();
  let mountedWindow = null;
  let disposed = false;
  const STORAGE_KEY = "rpg_status_bar_pos";
  const VALID_THEMES = new Set(["warm-white", "dark", "green", "classic-dark"]);
  const DARK_THEMES = new Set(["dark", "classic-dark"]);
  const THEME_APPEARANCE = {
    "warm-white": { brightness: 1, saturation: 1 },
    "green": { brightness: 0.98, saturation: 0.98 },
    "dark": { brightness: 0.7, saturation: 0.9 },
    "classic-dark": { brightness: 0.76, saturation: 0.92 }
  };
  let _cachedFateTraits = null; // Lưu tạm đặc chất do Vòng quay số mệnh sinh ra, đóng hộp thoại cũng không mất.
  let _syncedTheme = "";

  // Bảng tham chiếu dọn tài nguyên: lưu mọi thứ cần giải phóng khi cleanup.
  const _cleanupRefs = {
    intervals: [],        // ID trả về từ setInterval
    observers: [],        // Thực thể MutationObserver
    docEvents: [],        // Sự kiện đã đăng ký trên document/parentDoc: { target, event, handler, options }
    eventSourceOff: null, // Hàm hủy đăng ký mvu_data_updated
    setStateWrapped: false // Đánh dấu setState đã được bọc hay chưa để tránh bọc lặp
  };
  const _panelTabState = {
    currentTabIndex: 0,
    scrollPositions: {}
  };

  const getCore = () => {
    try {
      const win = window.parent || window;
      const $ = window.jQuery || win.jQuery;
      return { window: win, $, getDB: () => win.AutoCardUpdaterAPI || window.AutoCardUpdaterAPI };
    } catch (e) {
      return { window: window, $: window.jQuery, getDB: () => window.AutoCardUpdaterAPI };
    }
  };

  // Script Tavern chạy trong iframe ẩn, còn nút giao diện jQuery gắn vào tài liệu máy chủ.
  const getPanelDocument = () => getCore().$("body")[0]?.ownerDocument || document;

  // Lớp tương thích bản Việt:
  // - Status bar gốc truy cập dữ liệu bằng key Trung.
  // - Card Việt lưu schema bằng key Việt có dấu.
  // Vì vậy khi đọc MVU sẽ tạo bản sao key Trung cho logic cũ dùng; khi ghi patch sẽ đổi path/value về key Việt.
  const STATUSBAR_LOCAL_TRANSLATIONS = [
    ['RPG \u72B6\u6001\u680F', 'Thanh trạng thái RPG'],
    ['RPG\u72B6\u6001\u680F\u60AC\u6D6E\u7403 - Brushed Metal\u98CE\u683C', 'Nút nổi thanh trạng thái RPG - phong cách Brushed Metal'],
    ['[\u5916\u7F6E\u72B6\u6001\u680F] \u811A\u672C\u5DF2\u52A0\u8F7D', '[Thanh trạng thái ngoài] Script đã tải'],
    ['jQuery \u672A\u627E\u5230，\u7B49\u5F85\u91CD\u8BD5...', 'Không tìm thấy jQuery, đang chờ thử lại...'],
    ['\u5DF2\u5B58\u5728，\u8DF3\u8FC7\u521D\u59CB\u5316', 'Đã tồn tại, bỏ qua khởi tạo'],
    ['\u5F00\u59CB\u521D\u59CB\u5316...', 'Bắt đầu khởi tạo...'],
    ['\u521D\u59CB\u5316\u5B8C\u6210', 'Khởi tạo hoàn tất'],
    ['\u5F00\u59CB\u6E05\u7406...', 'Bắt đầu dọn dẹp...'],
    ['\u6E05\u7406\u5B8C\u6210', 'Dọn dẹp hoàn tất'],
    ['\u80CC\u666F\u56FE\u7247\u5DF2\u52A0\u8F7D', 'Đã tải ảnh nền'],
    ['\u80CC\u666F\u56FE\u7247\u52A0\u8F7D\u5931\u8D25，\u91CD\u8BD5\u4E2D...', 'Tải ảnh nền thất bại, đang thử lại...'],
    ['\u80CC\u666F\u56FE\u7247\u91CD\u65B0\u52A0\u8F7D\u6210\u529F', 'Tải lại ảnh nền thành công'],
    ['\u80CC\u666F\u56FE\u7247\u52A0\u8F7D\u5931\u8D25', 'Tải ảnh nền thất bại'],
    ['MVU\u7CFB\u7EDF\u4E0D\u53EF\u7528', 'Hệ thống MVU không khả dụng'],
    ['\u65E0\u6CD5\u83B7\u53D6\u6E38\u620F\u6570\u636E', 'Không thể lấy dữ liệu trò chơi'],
    ['MVU\u6570\u636E\u66F4\u65B0\u6210\u529F', 'Cập nhật dữ liệu MVU thành công'],
    ['\u5E94\u7528MVU\u66F4\u65B0\u5931\u8D25:', 'Áp cập nhật MVU thất bại:'],
    ['\u64CD\u4F5C\u5931\u8D25:', 'Thao tác thất bại:'],
    ['\u672A\u77E5\u9519\u8BEF', 'Lỗi không xác định'],
    ['\u53D6\u6D88', 'Hủy'],
    ['\u786E\u5B9A', 'Xác nhận'],
    ['\u5173\u95ED', 'Đóng'],
    ['\u5173\u95ED\u72B6\u6001\u9762\u677F', 'Đóng bảng trạng thái'],
    ['\u72B6\u6001\u680F', 'Thanh trạng thái'],
    ['\u5934\u50CF', 'Ảnh đại diện'],
    ['\u79CD\u65CF\u68CB\u5B50\u6536\u96C6\u8FDB\u5EA6', 'Tiến độ sưu tập quân cờ chủng tộc'],
    ['\u6682\u65E0\u7279\u8D28', 'Chưa có đặc chất'],
    ['\u88C5\u5907\u7BB1\u4E3A\u7A7A', 'Hòm trang bị đang trống'],
    ['\u4ED3\u5E93\u4E3A\u7A7A', 'Kho đang trống'],
    ['\u6280\u80FD\u4FDD\u5B58\u5931\u8D25', 'Lưu kỹ năng thất bại'],
    ['\u6280\u80FD\u6811\u6570\u636E\u4E0D\u5B58\u5728', 'Không tồn tại dữ liệu cây kỹ năng'],
    ['\u6218\u6597\u4E2D\u65E0\u6CD5\u66F4\u6362\u6280\u80FD', 'Không thể thay kỹ năng trong chiến đấu'],
    ['\u7EC4\u5408\u6280\u80FD\u69FD\u4FDD\u5B58\u5931\u8D25', 'Lưu ô kỹ năng tổ hợp thất bại'],
    ['\u6CA1\u6709\u53EF\u88C5\u5907\u6280\u80FD', 'không có kỹ năng có thể trang bị'],
    ['\u5DF2\u5378\u4E0B', 'Đã tháo'],
    ['\u5DF2\u914D\u7F6E', 'Đã cấu hình'],
    ['RP\u4E0D\u8DB3', 'Không đủ RP'],
    ['\u6CA1\u6709\u7A7A\u95F2\u69FD\u4F4D，\u8BF7\u5148\u8D2D\u4E70\u69FD\u4F4D', 'Không còn ô trống, hãy mua ô trước'],
    ['\u6CA1\u6709\u7A7A\u95F2\u69FD\u4F4D', 'Không còn ô trống'],
    ['AI\u751F\u6210\u5931\u8D25:', 'AI sinh thất bại:'],
    ['\u88C5\u5907\u64CD\u4F5C\u5904\u7406\u4E2D，\u8BF7\u7A0D\u540E\u518D\u8BD5', 'Đang xử lý thao tác trang bị, vui lòng thử lại sau'],
    ['\u88C5\u5907\u4E0D\u5B58\u5728', 'Trang bị không tồn tại'],
    ['\u7279\u6B8A\u88C5\u5907\u69FD\u5DF2\u88AB\u5360\u7528，\u65E0\u6CD5\u515C\u5E95\u88C5\u5907', 'Ô trang bị đặc biệt đã bị chiếm, không thể trang bị dự phòng'],
    ['\u8BE5\u88C5\u5907\u672A\u7A7F\u6234', 'Trang bị này chưa được mặc'],
    ['\u96BE\u5EA6\u9700\u89D2\u8272\u8FBE\u5230', 'Độ khó này yêu cầu nhân vật đạt'],
    ['\u5DF2\u5207\u6362\u4E3A', 'Đã chuyển sang'],
    ['\u81EA\u5B9A\u4E49\u96BE\u5EA6\u5DF2\u4FDD\u5B58', 'Đã lưu độ khó tùy chỉnh'],
    ['\u6218\u6597\u4E2D\u65E0\u6CD5\u624B\u52A8\u5207\u6362\u9AD8\u7EA7\u6280\u80FD\u7EC4', 'Không thể tự đổi nhóm kỹ năng cao cấp trong chiến đấu'],
    ['\u6280\u80FD\u6570\u636E\u8BFB\u53D6\u5931\u8D25，\u65E0\u6CD5\u9501\u5B9A', 'Đọc dữ liệu kỹ năng thất bại, không thể khóa'],
    ['\u6280\u80FD\u9501\u5B9A\u4FDD\u5B58\u5931\u8D25', 'Lưu trạng thái khóa kỹ năng thất bại'],
    ['\u8BF7\u5148\u9009\u62E9\u8981\u9500\u6BC1\u7684\u7269\u54C1', 'Hãy chọn vật phẩm cần phá hủy trước'],
    ['\u8BF7\u5148\u9009\u62E9\u8981\u79FB\u51FA\u4ED3\u5E93\u7684\u7269\u54C1', 'Hãy chọn vật phẩm cần chuyển khỏi kho trước'],
    ['\u8BF7\u5148\u9009\u62E9\u8981\u79FB\u5165\u4ED3\u5E93\u7684\u7269\u54C1', 'Hãy chọn vật phẩm cần chuyển vào kho trước'],
    ['\u5DF2\u5220\u9664\u4EFB\u52A1:', 'Đã xóa nhiệm vụ:'],
    ['\u5F53\u524D\u4E8B\u4EF6', 'Sự kiện hiện tại'],
    ['\u60CA\u609A\u4E50\u56ED\u526F\u672C\u8BC4\u4EF7', 'Đánh giá phụ bản Kinh Tủng Lạc Viên'],
    ['\u60CA\u609A\u4E50\u56ED\u526F\u672C', 'Phụ bản Kinh Tủng Lạc Viên'],
    ['\u9F99\u65CF\u526F\u672C', 'Phụ bản Long Tộc'],
    ['\u8FDB\u884C\u4E2D', 'Đang tiến hành'],
    ['\u5DF2\u5B8C\u6210', 'Đã hoàn thành'],
    ['\u5C60\u9F99\u4E0E\u90FD\u5E02\u65E5\u5E38', 'Đồ Long và Đô Thị Thường Nhật'],
    ['\u521B\u4E16\u56DE\u5ECA', 'Hành lang Sáng thế'],
    ['\u5927\u660E\u5FD7\u5F02', 'Đại Minh Chí Dị'],
    ['\u7425\u73C0\u4E4B\u5251', 'Kiếm Hổ Phách'],
    ['\u5200\u5251\u795E\u57DF', 'Sword Art Online'],
    ['\u6742\u5175', 'Lính tạp'],
    ['\u7CBE\u9510', 'Tinh nhuệ'],
    ['\u9996\u9886', 'Thủ lĩnh'],
    ['\u9886\u4E3B', 'Lãnh chúa'],
    ['\u7B80\u5355', 'Dễ'],
    ['\u56F0\u96BE', 'Khó'],
    ['\u738B\u8005', 'Vương giả'],
    ['\u5669\u68A6', 'Ác mộng'],
    ['\u56DE\u5408', 'hiệp'],
    ['\u6807\u51C6\u6A21\u5F0F', 'Chế độ tiêu chuẩn'],
    ['\u7834\u9650\u6A21\u5F0F', 'Chế độ phá giới hạn'],
    ['\u751F\u6210\u4E2D...', 'Đang sinh...'],
    ['\u5F00\u59CB\u751F\u6210', 'Bắt đầu sinh'],
    ['\u65B0\u6280\u80FD\u6811\u9884\u89C8', 'Xem trước cây kỹ năng mới'],
    ['\u91CD\u65B0\u751F\u6210', 'Sinh lại'],
    ['\u653E\u5F03', 'Bỏ qua'],
    ['\u786E\u8BA4\u66FF\u6362', 'Xác nhận thay thế'],
    ['\u8BF7\u68C0\u67E5\u751F\u6210\u7684\u6280\u80FD\u6811，\u786E\u8BA4\u65E0\u8BEF\u540E\u70B9\u51FB「\u786E\u8BA4\u66FF\u6362」\u5E94\u7528\u5230\u89D2\u8272。', 'Hãy kiểm tra cây kỹ năng vừa sinh; nếu đúng, bấm “Xác nhận thay thế” để áp dụng cho nhân vật.'],
    ['\u4E0D\u5E26\u9884\u8BBE\u548C\u4E16\u754C\u4E66，\u751F\u6210\u6210\u529F\u7387\u9AD8，\u4F46\u65E0\u6CD5\u7834\u9650', 'Không kèm preset và worldbook, tỷ lệ sinh thành công cao hơn nhưng không thể phá giới hạn'],
    ['\u804C\u4E1A\u7279\u6B8A', 'Đặc biệt nghề'],
    ['\u4E3B\u52A8', 'Chủ động'],
    ['\u53EC\u5524', 'Triệu hồi'],
    ['\u88AB\u52A8', 'Bị động'],
    ['\u8F85\u52A9', 'Hỗ trợ'],
    ['\u7279\u6B8A', 'Đặc biệt'],
    ['\u89C9\u9192\u4E00', 'Thức tỉnh một'],
    ['\u89C9\u9192\u4E8C', 'Thức tỉnh hai'],
    ['\u89C9\u9192\u4E09', 'Thức tỉnh ba'],
    ['\u89C9\u9192', 'Thức tỉnh'],
    ['\u57FA\u7840', 'Nền tảng'],
    ['\u8F6C\u804C', 'Chuyển chức'],
    ['\u8FDB\u9636', 'Nâng cao'],
    ['\u5FC5\u6740', 'Tất sát'],
    ['\u5965\u4E49', 'Áo nghĩa'],
    ['\u795E\u5668', 'Thần khí'],
    ['\u666E\u901A', 'Thường'],
    ['\u7CBE\u826F', 'Tinh xảo'],
    ['\u7A00\u6709', 'Hiếm'],
    ['\u5353\u8D8A', 'Xuất sắc'],
    ['\u4F20\u8BF4', 'Truyền thuyết'],
    ['\u53F2\u8BD7', 'Sử thi'],
    ['\u795E\u8BDD', 'Thần thoại'],
    ['\u65E0', 'Không'],
    ['\u6C38\u4E45', 'Vĩnh viễn'],
    ['\u6B66\u5668', 'Vũ khí'],
    ['\u9632\u5177', 'Giáp'],
    ['\u9996\u9970', 'Trang sức'],
    ['\u7279\u6B8A\u88C5\u5907', 'Trang bị đặc biệt'],
    ['\u4E3B\u624B', 'Tay chính'],
    ['\u526F\u624B', 'Tay phụ'],
    ['\u62A4\u80A9', 'Giáp vai'],
    ['\u4E0A\u8863', 'Áo'],
    ['\u8170\u5E26', 'Đai lưng'],
    ['\u4E0B\u88C5', 'Quần'],
    ['\u978B\u5B50', 'Giày'],
    ['\u6212\u6307', 'Nhẫn'],
    ['\u624B\u956F', 'Vòng tay'],
    ['\u9879\u94FE', 'Dây chuyền'],
    ['\u6D88\u8017\u54C1', 'Vật phẩm tiêu hao'],
    ['\u6750\u6599', 'Nguyên liệu'],
    ['\u6742\u7269', 'Tạp vật'],
    ['\u4EFB\u52A1\u7269\u54C1', 'Vật phẩm nhiệm vụ'],
    ['\u552F\u4E00\u7269\u54C1', 'Vật phẩm duy nhất'],
    ['\u529B\u91CF', 'Sức mạnh'],
    ['\u654F\u6377', 'Nhanh nhẹn'],
    ['\u4F53\u8D28', 'Thể chất'],
    ['\u667A\u529B', 'Trí lực'],
    ['\u611F\u77E5', 'Cảm nhận'],
    ['\u9B45\u529B', 'Mị lực'],
    ['\u901F\u5EA6', 'Tốc độ'],
    ['\u795E\u7075\u79CD', 'Thần Linh Chủng'],
    ['\u5E7B\u60F3\u79CD', 'Huyễn Tưởng Chủng'],
    ['\u7CBE\u7075\u79CD', 'Tinh Linh Chủng'],
    ['\u9F99\u7CBE\u79CD', 'Long Tinh Chủng'],
    ['\u5DE8\u4EBA\u79CD', 'Cự Nhân Chủng'],
    ['\u5929\u7FFC\u79CD', 'Thiên Dực Chủng'],
    ['\u68EE\u7CBE\u79CD', 'Sâm Tinh Chủng'],
    ['\u5996\u9B54\u79CD', 'Yêu Ma Chủng'],
    ['\u5996\u7CBE\u79CD', 'Yêu Tinh Chủng'],
    ['\u673A\u51EF\u79CD', 'Cơ Khải Chủng'],
    ['\u5730\u7CBE\u79CD', 'Địa Tinh Chủng'],
    ['\u5438\u8840\u79CD', 'Hấp Huyết Chủng'],
    ['\u6708\u548F\u79CD', 'Nguyệt Vịnh Chủng'],
    ['\u517D\u4EBA\u79CD', 'Thú Nhân Chủng'],
    ['\u6D77\u6816\u79CD', 'Hải Tê Chủng'],
    ['\u4EBA\u7C7B\u79CD', 'Nhân Loại Chủng'],
    ['\u9B3C\u5251\u58EB(\u7537)', 'Quỷ kiếm sĩ (nam)'],
    ['\u9B3C\u5251\u58EB(\u5973)', 'Quỷ kiếm sĩ (nữ)'],
    ['\u683C\u6597\u5BB6(\u7537)', 'Võ đấu gia (nam)'],
    ['\u683C\u6597\u5BB6(\u5973)', 'Võ đấu gia (nữ)'],
    ['\u795E\u67AA\u624B(\u7537)', 'Thần xạ thủ (nam)'],
    ['\u795E\u67AA\u624B(\u5973)', 'Thần xạ thủ (nữ)'],
    ['\u9B54\u6CD5\u5E08(\u7537)', 'Pháp sư (nam)'],
    ['\u9B54\u6CD5\u5E08(\u5973)', 'Pháp sư (nữ)'],
    ['\u5723\u804C\u8005(\u7537)', 'Thánh chức giả (nam)'],
    ['\u5723\u804C\u8005(\u5973)', 'Thánh chức giả (nữ)'],
    ['\u9B54\u67AA\u58EB', 'Ma thương sĩ'],
    ['\u67AA\u5251\u58EB', 'Thương kiếm sĩ'],
    ['\u9ED1\u6697\u6B66\u58EB', 'Hắc ám võ sĩ'],
    ['\u6697\u591C\u4F7F\u8005', 'Sứ giả đêm tối'],
    ['\u5B88\u62A4\u8005', 'Hộ vệ'],
    ['\u5F13\u7BAD\u624B', 'Cung thủ'],
    ['\u5251\u9B42', 'Kiếm hồn'],
    ['\u9B3C\u6CE3', 'Quỷ Khấp'],
    ['\u72C2\u6218\u58EB', 'Cuồng chiến sĩ'],
    ['\u963F\u4FEE\u7F57', 'Ashura'],
    ['\u5251\u5F71', 'Kiếm ảnh'],
    ['\u9A6D\u5251\u58EB', 'Ngự kiếm sĩ'],
    ['\u6697\u5E1D', 'Ám Đế'],
    ['\u5951\u9B54\u8005', 'Khế ma giả'],
    ['\u6D41\u6D6A\u6B66\u58EB', 'Lãng khách võ sĩ'],
    ['\u5203\u5F71', 'Nhận Ảnh'],
    ['\u6C14\u529F\u5E08(\u7537)', 'Khí công sư (nam)'],
    ['\u6563\u6253(\u7537)', 'Tán đả gia (nam)'],
    ['\u8857\u9738(\u7537)', 'Đấu sĩ đường phố (nam)'],
    ['\u67D4\u9053\u5BB6(\u7537)', 'Nhu đạo gia (nam)'],
    ['\u7537\u8857\u9738', 'Đấu sĩ đường phố (nam)'],
    ['\u6C14\u529F\u5E08(\u5973)', 'Khí công sư (nữ)'],
    ['\u6563\u6253(\u5973)', 'Tán đả gia (nữ)'],
    ['\u8857\u9738(\u5973)', 'Đấu sĩ đường phố (nữ)'],
    ['\u67D4\u9053\u5BB6(\u5973)', 'Nhu đạo gia (nữ)'],
    ['\u6C14\u529F\u5E08', 'Khí công sư'],
    ['\u6563\u6253', 'Tán đả gia'],
    ['\u8857\u9738', 'Đấu sĩ đường phố'],
    ['\u67D4\u9053\u5BB6', 'Nhu đạo gia'],
    ['\u6F2B\u6E38\u67AA\u624B(\u7537)', 'Xạ thủ du hiệp (nam)'],
    ['\u67AA\u70AE\u5E08(\u7537)', 'Pháo thủ (nam)'],
    ['\u673A\u68B0\u5E08(\u7537)', 'Cơ giới sư (nam)'],
    ['\u5F39\u836F\u4E13\u5BB6(\u7537)', 'Chuyên gia đạn dược (nam)'],
    ['\u5408\u91D1\u6218\u58EB', 'Chiến sĩ hợp kim'],
    ['\u6F2B\u6E38\u67AA\u624B(\u5973)', 'Xạ thủ du hiệp (nữ)'],
    ['\u67AA\u70AE\u5E08(\u5973)', 'Pháo thủ (nữ)'],
    ['\u673A\u68B0\u5E08(\u5973)', 'Cơ giới sư (nữ)'],
    ['\u5F39\u836F\u4E13\u5BB6(\u5973)', 'Chuyên gia đạn dược (nữ)'],
    ['\u6F2B\u6E38\u67AA\u624B', 'Xạ thủ du hiệp'],
    ['\u67AA\u70AE\u5E08', 'Pháo thủ'],
    ['\u673A\u68B0\u5E08', 'Cơ giới sư'],
    ['\u5F39\u836F\u4E13\u5BB6', 'Chuyên gia đạn dược'],
    ['\u5143\u7D20\u7206\u7834\u5E08', 'Bộc phá nguyên tố sư'],
    ['\u51B0\u7ED3\u5E08(\u7537)', 'Băng kết sư (nam)'],
    ['\u8840\u6CD5\u5E08', 'Huyết pháp sư'],
    ['\u9010\u98CE\u8005', 'Người đuổi gió'],
    ['\u6B21\u5143\u884C\u8005', 'Lữ khách thứ nguyên'],
    ['\u5143\u7D20\u5E08', 'Nguyên tố sư'],
    ['\u53EC\u5524\u5E08', 'Triệu hồi sư'],
    ['\u6218\u6597\u6CD5\u5E08', 'Chiến đấu pháp sư'],
    ['\u9B54\u9053\u5B66\u8005', 'Học giả ma đạo'],
    ['\u5C0F\u9B54\u5973', 'Tiểu ma nữ'],
    ['\u51B0\u7ED3\u5E08(\u5973)', 'Băng kết sư (nữ)'],
    ['\u51B0\u7ED3\u5E08', 'Băng kết sư'],
    ['\u5723\u9A91\u58EB(\u7537)', 'Thánh kỵ sĩ (nam)'],
    ['\u84DD\u62F3\u5723\u4F7F', 'Thánh sứ Quyền Xanh'],
    ['\u9A71\u9B54\u5E08', 'Trừ ma sư'],
    ['\u590D\u4EC7\u8005', 'Kẻ phục thù'],
    ['\u5723\u9A91\u58EB(\u5973)', 'Thánh kỵ sĩ (nữ)'],
    ['\u5F02\u7AEF\u5BA1\u5224\u8005', 'Thẩm phán Dị Đoan'],
    ['\u5DEB\u5973', 'Miko'],
    ['\u8BF1\u9B54\u8005', 'Dụ ma giả'],
    ['\u5723\u9A91\u58EB', 'Thánh kỵ sĩ'],
    ['\u5F81\u6218\u8005', 'Chinh chiến giả'],
    ['\u51B3\u6218\u8005', 'Quyết chiến giả'],
    ['\u72E9\u730E\u8005', 'Thợ săn'],
    ['\u6697\u67AA\u58EB', 'Ám thương sĩ'],
    ['\u7279\u5DE5', 'Đặc công'],
    ['\u6218\u7EBF\u4F63\u5175', 'Lính đánh thuê tiền tuyến'],
    ['\u6697\u5203', 'Ám nhận'],
    ['\u6E90\u80FD\u4E13\u5BB6', 'Chuyên gia nguyên năng'],
    ['\u523A\u5BA2', 'Sát thủ'],
    ['\u6B7B\u7075\u672F\u58EB', 'Tử linh thuật sĩ'],
    ['\u5FCD\u8005', 'Ninja'],
    ['\u5F71\u821E\u8005', 'Vũ giả bóng tối'],
    ['\u7CBE\u7075\u9A91\u58EB', 'Kỵ sĩ tinh linh'],
    ['\u6DF7\u6C8C\u9B54\u7075', 'Hỗn độn ma linh'],
    ['\u5E15\u62C9\u4E01', 'Paladin'],
    ['\u9F99\u9A91\u58EB', 'Long kỵ sĩ'],
    ['\u7F2A\u65AF', 'Muse'],
    ['\u65C5\u4EBA', 'Lữ khách'],
    ['\u730E\u4EBA', 'Thợ săn'],
    ['\u5996\u62A4\u4F7F', 'Yêu hộ sứ']
  ];
  const STATUSBAR_LOCAL_TRANSLATIONS_SORTED = STATUSBAR_LOCAL_TRANSLATIONS
    .slice()
    .sort((a, b) => String(b[0]).length - String(a[0]).length);

  const getStatusBarHost = () => {
    try { return window.parent || window; } catch (e) { return window; }
  };

  const isStatusBarMvuBridgeReady = () => {
    try {
      const host = getStatusBarHost();
      return host.__card36MvuBridgeReady === true
        && typeof host.__card36PrepareCalculatorRuntimeData === 'function'
        && typeof host.__card36RestoreCalculatorRuntimeData === 'function'
        && typeof host.__card36RestoreCalculatorKey === 'function';
    } catch (e) {
      return false;
    }
  };

  const cloneStatusBarData = (value) => {
    if (value === null || value === undefined) return value;
    try {
      if (typeof structuredClone === 'function') return structuredClone(value);
    } catch (e) { }
    try { return JSON.parse(JSON.stringify(value)); } catch (e) { return value; }
  };

  const translateStatusBarRuntimeText = (value) => {
    if (typeof value !== 'string') return value;
    let out = value;
    try {
      const host = getStatusBarHost();
      if (typeof host.__card36TranslateRuntimeText === 'function') {
        out = host.__card36TranslateRuntimeText(out);
      }
    } catch (e) { }
    for (const [from, to] of STATUSBAR_LOCAL_TRANSLATIONS_SORTED) {
      if (out.includes(from)) out = out.split(from).join(to);
    }
    return out;
  };

  const resolveStatusBarSourceText = (value) => {
    if (typeof value !== 'string') return value;
    const text = value.trim();
    for (const [from, to] of STATUSBAR_LOCAL_TRANSLATIONS) {
      if (text === to) return from;
    }
    return text;
  };

  const prepareStatusBarRuntimeData = (statData) => {
    const cloned = cloneStatusBarData(statData);
    try {
      const host = getStatusBarHost();
      if (isStatusBarMvuBridgeReady()) {
        return host.__card36PrepareCalculatorRuntimeData(cloned);
      }
    } catch (e) {
      try { console.warn('[RPG StatusBar]', 'Chuẩn bị dữ liệu status bar thất bại:', e); } catch (_) { }
    }
    try { console.warn('[RPG StatusBar]', 'Cầu nối MVU Việt chưa sẵn sàng; tạm dừng đọc để tránh dùng nhầm key.'); } catch (_) { }
    return {};
  };

  const restoreStatusBarRuntimeData = (value) => {
    const cloned = cloneStatusBarData(value);
    try {
      const host = getStatusBarHost();
      if (isStatusBarMvuBridgeReady()) {
        return host.__card36RestoreCalculatorRuntimeData(cloned);
      }
    } catch (e) {
      try { console.warn('[RPG StatusBar]', 'Khôi phục dữ liệu status bar thất bại:', e); } catch (_) { }
    }
    throw new Error('Cầu nối MVU Việt chưa sẵn sàng; đã hủy ghi dữ liệu để tránh tạo nhánh key Trung.');
  };

  const encodeJsonPointerToken = (token) => String(token || '').replace(/~/g, '~0').replace(/\//g, '~1');

  const STATUSBAR_DYNAMIC_PATCH_KEY_RULES = [
    { prefix: ['\u4EBA\u7269', '\u88C5\u5907\u5217\u8868'], suffixMin: 1 },
    { prefix: ['\u4EBA\u7269', '\u80CC\u5305', '\u9053\u5177'], suffixMin: 0 },
    { prefix: ['\u4EBA\u7269', '\u7279\u8D28'], suffixMin: 0 },
    { prefix: ['\u4EBA\u7269', '\u707E\u5384'], suffixMin: 0 },
    { prefix: ['\u7CFB\u7EDF\u914D\u7F6E', '\u540C\u884C\u57FA\u51C6\u7B49\u7EA7'], suffixMin: 0 },
    { prefix: ['\u4EBA\u7269', '\u72B6\u6001\u6548\u679C'], suffixMin: 0 },
    { prefix: ['\u4EBA\u7269', '\u4E3B\u52A8\u6280\u80FD\u69FD'], suffixMin: 1 },
    { prefix: ['\u4EBA\u7269', '\u89C9\u9192\u6280\u80FD\u69FD'], suffixMin: 1 },
    { prefix: ['\u4EBA\u7269', '\u8FDE\u643A\u5965\u4E49\u69FD'], suffixMin: 1 },
    { prefix: ['\u4EBA\u7269', '\u6280\u80FD\u6811', '\u6280\u80FD\u5217\u8868'], suffixMin: 1 },
    { prefix: ['\u4EFB\u52A1\u5217\u8868'], suffixMin: 0 },
    { prefix: ['\u7F81\u7ECA\u5217\u8868'], suffixMin: 0 }
  ];

  const STATUSBAR_DYNAMIC_RECORD_CONTAINERS = [
    { path: ['\u4EBA\u7269', '\u88C5\u5907\u5217\u8868'] },
    { path: ['\u4EBA\u7269', '\u80CC\u5305', '\u9053\u5177'] },
    { path: ['\u4EBA\u7269', '\u7279\u8D28'] },
    { path: ['\u4EBA\u7269', '\u707E\u5384'] },
    { path: ['\u7CFB\u7EDF\u914D\u7F6E', '\u540C\u884C\u57FA\u51C6\u7B49\u7EA7'] },
    { path: ['\u4EBA\u7269', '\u72B6\u6001\u6548\u679C'] },
    { path: ['\u4EBA\u7269', '\u4E3B\u52A8\u6280\u80FD\u69FD'] },
    { path: ['\u4EBA\u7269', '\u89C9\u9192\u6280\u80FD\u69FD'] },
    { path: ['\u4EBA\u7269', '\u6280\u80FD\u6811', '\u6280\u80FD\u5217\u8868'] },
    { path: ['\u4EFB\u52A1\u5217\u8868'] },
    { path: ['\u9644\u8FD1\u7684\u4EBA'] },
    { path: ['\u7F81\u7ECA\u5217\u8868'] },
    { path: ['\u7F81\u7ECA\u5217\u8868', '*', '\u88C5\u5907\u5217\u8868'] },
    { path: ['\u7F81\u7ECA\u5217\u8868', '*', '\u6280\u80FD'] },
    { path: ['\u7F81\u7ECA\u5217\u8868', '*', '\u8FDE\u643A\u5965\u4E49'] },
    { path: ['\u6838\u5FC3\u8D44\u4EA7'] },
    { path: ['\u6838\u5FC3\u8D44\u4EA7', '*', '\u5EFA\u8BBE\u5E8F\u5217'] },
    { path: ['\u5F53\u524D\u4E8B\u4EF6', '\u60CA\u609A\u4E50\u56ED\u526F\u672C'] },
    { path: ['\u5F53\u524D\u4E8B\u4EF6', '\u60CA\u609A\u4E50\u56ED\u526F\u672C\u8BC4\u4EF7'] },
    { path: ['\u5F53\u524D\u4E8B\u4EF6', '\u9F99\u65CF\u526F\u672C'] },
    { path: ['\u5F53\u524D\u4E8B\u4EF6', '\u8BE1\u79D8\u5730\u6D77\u526F\u672C'] },
    { path: ['\u5F53\u524D\u4E8B\u4EF6', '\u7425\u73C0\u4E4B\u5251\u526F\u672C'] },
    { path: ['\u4E16\u754C\u4FE1\u606F', '\u5927\u4E8B\u4EF6'] },
    { path: ['\u4E16\u754C\u4FE1\u606F', '\u5267\u60C5\u4FEE\u6B63'] }
  ];

  const doesStatusBarDynamicContainerMatch = (parts, pattern) => (
    pattern.length <= parts.length
    && pattern.every((segment, index) => segment === '*' || segment === parts[index])
  );

  const getStatusBarDynamicPatchKeyIndices = (parts) => {
    const dynamicIndices = new Set();
    for (const rule of STATUSBAR_DYNAMIC_RECORD_CONTAINERS) {
      if (!doesStatusBarDynamicContainerMatch(parts, rule.path)) continue;
      if (rule.preserveTail) {
        for (let index = rule.path.length; index < parts.length; index += 1) {
          dynamicIndices.add(index);
        }
      } else if (parts.length > rule.path.length) {
        dynamicIndices.add(rule.path.length);
      }
    }
    return dynamicIndices;
  };

  const restoreStatusBarSchemaKey = (key) => {
    const host = getStatusBarHost();
    if (!isStatusBarMvuBridgeReady()) {
      throw new Error('Cầu nối MVU Việt chưa sẵn sàng.');
    }
    return host.__card36RestoreCalculatorKey(key);
  };

  const restoreStatusBarPatchPath = (path) => {
    if (typeof path !== 'string' || !path.startsWith('/')) return path;
    const parts = splitPatchPath(path);
    const dynamicKeyIndices = getStatusBarDynamicPatchKeyIndices(parts);
    return '/' + parts.map((part, index) => (
      encodeJsonPointerToken(dynamicKeyIndices.has(index) ? part : restoreStatusBarSchemaKey(part))
    )).join('/');
  };

  const restoreStatusBarPatchForWrite = (patch) => {
    if (!patch || typeof patch !== 'object') return patch;
    const nextPatch = { ...patch, path: restoreStatusBarPatchPath(patch.path) };
    if (Object.prototype.hasOwnProperty.call(nextPatch, 'value')) {
      nextPatch.value = restoreStatusBarRuntimeData(nextPatch.value);
    }
    return nextPatch;
  };

  const localizeStatusBarDom = (root = null) => {
    try {
      const { window: win } = getCore();
      const doc = win.document || document;
      const rootEl = root || doc.getElementById(`${SCRIPT_ID}-panel`) || doc.getElementById(`${SCRIPT_ID}-toggle`);
      if (!rootEl) return;
      const nodeFilter = win.NodeFilter || NodeFilter;
      const skipTags = new Set(['SCRIPT', 'STYLE', 'TEXTAREA', 'CODE', 'PRE', 'SVG']);
      const walker = doc.createTreeWalker(rootEl, nodeFilter.SHOW_TEXT, {
        acceptNode(node) {
          const parent = node.parentElement;
          if (!parent || skipTags.has(parent.tagName)) return nodeFilter.FILTER_REJECT;
          return /[\u3400-\u9fff]/.test(node.nodeValue || '') ? nodeFilter.FILTER_ACCEPT : nodeFilter.FILTER_REJECT;
        }
      });
      const textNodes = [];
      while (walker.nextNode()) textNodes.push(walker.currentNode);
      textNodes.forEach(node => {
        const next = translateStatusBarRuntimeText(node.nodeValue || '');
        if (next !== node.nodeValue) node.nodeValue = next;
      });
      if (rootEl.querySelectorAll) {
        rootEl.querySelectorAll('[title], [aria-label], [placeholder], [value]').forEach(el => {
          ['title', 'aria-label', 'placeholder', 'value'].forEach(attr => {
            if (!el.hasAttribute(attr)) return;
            const cur = el.getAttribute(attr);
            if (!cur || !/[\u3400-\u9fff]/.test(cur)) return;
            const next = translateStatusBarRuntimeText(cur);
            if (next !== cur) el.setAttribute(attr, next);
          });
        });
      }
    } catch (e) { }
  };

  // Save cũ vẫn có thể đưa “Thần khí”; mọi hiển thị và ghi mới thống nhất về “Xuất sắc”.
  const QUALITY_NAME_INPUT_MAP = Object.freeze({
    'Thường': '\u666E\u901A',
    'Tinh xảo': '\u7CBE\u826F',
    'Hiếm': '\u7A00\u6709',
    'Xuất sắc': '\u5353\u8D8A',
    'Thần khí': '\u795E\u5668',
    'Truyền thuyết': '\u4F20\u8BF4',
    'Sử thi': '\u53F2\u8BD7',
    'Thần thoại': '\u795E\u8BDD'
  });
  const normalizeQualityName = (value) => {
    const raw = String(value ?? '').trim();
    const normalized = QUALITY_NAME_INPUT_MAP[raw] || raw;
    return normalized === '\u795E\u5668' ? '\u5353\u8D8A' : normalized;
  };

  // 战斗中检测：从MVU变量获取 战斗.是否战斗中
  const isInBattle = () => {
    try {
      const data = fetchLatestMvuData();
      return data?.\u6218\u6597?.\u662F\u5426\u6218\u6597\u4E2D === true;
    } catch (e) {
      return false;
    }
  };

  const log = {
    prefix: "[RPG StatusBar]",
    info: (...args) => console.log(log.prefix, "📋", ...args.map(translateStatusBarRuntimeText)),
    debug: (...args) => console.log(log.prefix, "🔍", ...args.map(translateStatusBarRuntimeText)),
    error: (...args) => console.error(log.prefix, "❌", ...args.map(translateStatusBarRuntimeText)),
    warn: (...args) => console.warn(log.prefix, "⚠️", ...args.map(translateStatusBarRuntimeText)),
  };

  // ==================== Game-icons 内联 SVG 图标系统 ====================
  // 图标来源: https://game-icons.net/ (CC BY 3.0)

  // SVG 路径数据映射 - 在此填充各图标的 path data
  const SVG_PATHS = {
    // === 武器 ===
    weapon: 'M19.75 14.438c59.538 112.29 142.51 202.35 232.28 292.718l3.626 3.75.063-.062c21.827 21.93 44.04 43.923 66.405 66.25-18.856 14.813-38.974 28.2-59.938 40.312l28.532 28.53 68.717-68.717c42.337 27.636 76.286 63.646 104.094 105.81l28.064-28.06c-42.47-27.493-79.74-60.206-106.03-103.876l68.936-68.938-28.53-28.53c-11.115 21.853-24.413 42.015-39.47 60.593-43.852-43.8-86.462-85.842-130.125-125.47-.224-.203-.432-.422-.656-.625C183.624 122.75 108.515 63.91 19.75 14.437zm471.875 0c-83.038 46.28-154.122 100.78-221.97 161.156l22.814 21.562 56.81-56.812 13.22 13.187-56.438 56.44 24.594 23.186c61.802-66.92 117.6-136.92 160.97-218.72zm-329.53 125.906 200.56 200.53a402.965 402.965 0 0 1-13.405 13.032L148.875 153.53l13.22-13.186zm-76.69 113.28-28.5 28.532 68.907 68.906c-26.29 43.673-63.53 76.414-106 103.907l28.063 28.06c27.807-42.164 61.758-78.174 104.094-105.81l68.718 68.717 28.53-28.53c-20.962-12.113-41.08-25.5-59.937-40.313 17.865-17.83 35.61-35.433 53.157-52.97l-24.843-25.655-55.47 55.467c-4.565-4.238-9.014-8.62-13.374-13.062l55.844-55.844-24.53-25.374c-18.28 17.856-36.602 36.06-55.158 54.594-15.068-18.587-28.38-38.758-39.5-60.625z', // crossed-swords: 交叉双剑

    // === 防具 ===
    shoulder: 'M289.5 18.23c-1.8 38.71-3.3 77.44-5.1 116.17C193 155.6 90.37 194.8 19.02 245c18.37 36.5 37.26 73.4 53.17 104.7C54 365.3 35.9 381.4 18.32 397.8v96H460.6c-9.3-7.5-18.8-14.9-28.7-22.2l20.5-21.3c10.2 13 19.8 26.6 28.8 40.9l-14 2.6h26.5V249.7l-23.8 30c-6.7-9.4-13.7-18.7-21-27.8l27-57.1c6.3 9.9 12.3 19.9 17.8 29.7V18.23zm17.3 29.34c15.8 5.74 30.8 12.97 45 21.36l-11.9 78.17c-12.4-8.9-25-17-37.6-24.1zm62.2 32.4c16.1 11.1 31 23.83 44.8 37.43l-23.9 70.8c-10.8-10-21.8-19.5-33-28.4zm59.4 52.63c12.9 14.1 24.6 29 35.3 44.2l-27.9 59.3c-10-11.6-20.3-22.8-31.1-33.6zM101.8 264.2l17 73c-11.1-1.2-22.23-2.1-33.33-2.5l-36.75-72.3c17.48-.4 37.15.4 53.08 1.8zm19.8 2.2c20.7 2.6 41.6 6.7 62.4 12l.7 70.8c-15.2-3.8-30.6-7-46.1-9.4zm81.1 17.2c18.8 5.6 37.5 12.3 55.9 20.2L247.7 369c-14.6-5.5-29.4-10.4-44.3-14.7zm73.6 28.1c17.2 8.1 34.2 17.2 50.7 27.4l-19.8 55.8c-13.7-6.7-27.6-13-41.8-18.9zm66.9 37.8c16.4 11 32.3 23.1 47.5 36.2l-25.4 41.1c-13.4-8.1-27.2-15.9-41.4-23.3zm61.6 49c12.4 11.6 24.4 24.1 35.7 37.3l-23.9 24.8c-11.5-8.2-23.3-16.2-35.4-23.9z', // shoulder-scales: 肩甲鳞片
    chest: 'm208 56.643-16 64-98.568 14.082L256 175.365l162.568-40.64L320 120.643l-16-64-27.268 18.18-12.002 48.003h-17.46l-12.002-48.004zm-138.621 90.62L16 200.644l48 64 25.77-25.77 26.619-79.857zm373.242 0-47.01 11.753 26.62 79.857L448 264.643l48-64zm-308.717 16.132-20.123 60.369 13.81 55.246L247 345.348V191.67zm244.192 0L265 191.67v153.678l119.408-66.338 13.81-55.246zM144 308.715v56.314l103 30.627v-29.719zm224 0-103 57.223v29.718l103-30.627zm-224 75.54v56.388l103 14.714V414.88zm224 0L265 414.88v40.478l103-14.714z',    // shoulder-armor: 胸甲
    belt: 'M41.637 149.081c-8 8-12.614 12.191-15.688 18.338a24.99 24.99 0 0 0-.762 1.693c2.524 3.111 8.067 7.313 15.913 11.319.122-2.589.387-3.834.95-4.961.927-1.854 4.313-5.662 12.313-13.662zm428.726 0-12.726 12.727c8 8 11.386 11.808 12.312 13.662.564 1.127.829 2.372.951 4.96 7.846-4.005 13.39-8.207 15.913-11.318a24.987 24.987 0 0 0-.762-1.693c-3.074-6.147-7.688-10.338-15.688-18.338zM25 192.235v40.46c2.57 3.827 8.588 8.77 17.594 13.35-.09-7.824-.051-16.625.42-25.1.371-6.692.974-13.156 2.113-19.067a179.38 179.38 0 0 1-2.768-1.098c-6.406-2.606-12.164-5.418-17.359-8.545zm462 0c-5.195 3.127-10.953 5.94-17.36 8.545-.91.37-1.834.736-2.767 1.098 1.139 5.911 1.742 12.375 2.113 19.066.471 8.476.51 17.277.42 25.102 9.006-4.58 15.024-9.524 17.594-13.352zm-287.947 4.21-28.782 116.92L247 362.918v-53.037l32-16v-36.875l-32-16v-44.563zm65.947 0v33.437l32 16v59.125l-32 16v41.912l76.727-49.555-28.78-116.92zm-202.592 11.32c-.652 4.18-1.138 9.07-1.422 14.18-.6 10.81-.439 22.186-.238 31.54 10.017 3.447 21.35 6.541 33.205 9.176 3.023.672 6.078 1.305 9.143 1.916.167-11.67.634-24.206 1.959-36.127.382-3.437.808-6.83 1.314-10.152a577.925 577.925 0 0 1-10.223-2.047c-11.617-2.446-23.062-5.26-33.738-8.486zm387.184 0c-10.676 3.225-22.121 6.04-33.738 8.486a577.929 577.929 0 0 1-10.223 2.047c.506 3.321.932 6.715 1.314 10.152 1.325 11.921 1.792 24.456 1.96 36.127 3.064-.611 6.12-1.244 9.142-1.916 11.855-2.635 23.188-5.729 33.205-9.176.201-9.354.362-20.73-.238-31.54-.284-5.11-.77-10-1.422-14.18zm-325.36 13.69a143.349 143.349 0 0 0-1.287 8.983c-1.33 11.97-1.744 25.1-1.877 37.372a552.7 552.7 0 0 0 40.65 5.002l11.18-45.418c-13.402-1.03-30.389-2.98-48.666-5.94zm263.536 0c-18.277 2.96-35.264 4.909-48.666 5.939l11.18 45.418a552.7 552.7 0 0 0 40.65-5.002c-.133-12.272-.547-25.402-1.877-37.372-.345-3.098-.78-6.102-1.287-8.984zm-360.682 36.76 1.447 24.82c34.692 13.847 77.37 23.68 123.403 29.513l5.396-21.92c-20.851-1.924-44.708-5.38-67.283-10.397-18.38-4.084-35.837-9.177-50.203-15.562-4.55-2.022-8.838-4.14-12.76-6.453zm457.828 0c-3.922 2.314-8.21 4.432-12.76 6.454-14.366 6.385-31.824 11.478-50.203 15.562-22.575 5.017-46.432 8.473-67.283 10.397l5.396 21.92c46.033-5.834 88.711-15.666 123.403-29.514z', // belt-armor: 腰带护甲
    legs: 'm198.5 25-29.4 88.1c.3 2.5 1.6 4.9 5 7.8 3.9 3.4 10.5 6.8 18.7 9.6 16.6 5.5 40 8.5 63.2 8.5 23.2 0 46.6-3 63.2-8.5 8.2-2.8 14.8-6.2 18.7-9.6 3.4-2.9 4.7-5.3 5-7.8L313.5 25h-115zM39.03 41l-11.5 46H158.8l15.4-46H39.03zm298.77 0 15.4 46h131.3L473 41H337.8zM215 55h82v52h-82V55zm18 18v16h46V73h-46zM69.91 105c-5.4 12.2-10.48 29.1-15.13 48.5 50.82 3.4 89.62 5.8 122.92 7.4l1.9-16.2c-6.6-2.7-12.4-6-17.2-10.1-6.6-5.7-11.4-13.6-11.4-22.6v-1.5l1.8-5.5H69.91zm289.29 0 1.8 5.5v1.5c0 9-4.8 16.9-11.4 22.6-4.8 4.1-10.6 7.3-17.1 10.1l1.9 16.2c33.2-1.6 72-4 122.8-7.4-4.6-19.4-9.7-36.3-15.1-48.5h-82.9zm-162.6 45.3-27.2 230.8L256 482.2l86.6-101.1-27.2-230.8c-17.6 4.5-38.4 6.7-59.4 6.7s-41.8-2.2-59.4-6.7zM50.79 171.4c-3.01 14.3-5.78 29.6-8.3 45.3 53 3.5 93.41 6.2 127.71 7.9l5.4-45.7c-33.8-1.6-73.2-4.1-124.81-7.5zm410.41 0c-51.5 3.4-90.9 5.9-124.7 7.5l5.4 45.7c34.3-1.7 74.6-4.4 127.6-7.9-2.5-15.7-5.3-31-8.3-45.3zM39.76 234.6c-1 6.9-1.94 13.7-2.83 20.6-1.08 8.4-2.08 16.7-3.02 25 53.35 3.6 94.19 6.2 128.79 8l5.4-45.7c-34.6-1.7-75.25-4.4-128.34-7.9zm432.54 0c-53.1 3.5-93.7 6.2-128.3 7.9l5.3 45.7c34.6-1.8 75.5-4.4 128.8-8-.9-8.3-1.9-16.6-3-25-.9-6.9-1.8-13.7-2.8-20.6zM31.97 298.1c-1.68 16.2-3.04 31.7-4.11 45.6 52.58 3.5 92.94 6.2 127.34 8l5.4-45.6c-34.7-1.8-75.52-4.5-128.63-8zm448.03 0c-53.1 3.5-93.9 6.2-128.5 8l5.3 45.6c34.4-1.8 74.7-4.5 127.3-8-1-13.9-2.4-29.4-4.1-45.6zM26.6 361.7C25.54 378.2 25 391.6 25 400c0-.1.14 1.3 3.89 3.9 3.75 2.7 10.25 5.7 18.53 8.6 16.56 5.7 40.24 10.7 65.98 14.6 26.2 4 54.6 7 80.3 9l-42.6-49.6 2-16.8c-34.3-1.9-74.5-4.5-126.5-8zm458.8 0c-52 3.5-92.2 6.1-126.5 8l2 16.8-42.6 49.6c25.7-2 54.1-5 80.3-9 25.7-3.9 49.4-8.9 66-14.6 8.3-2.9 14.8-5.9 18.5-8.6 3.8-2.6 3.9-4 3.9-3.9 0-8.4-.5-21.8-1.6-38.3z',     // greaves: 护腿
    boots: 'M128 22.781c-11.101 10.941-19.822 27.6-26.076 41.203 6.044 20.063 11.083 40.869 27.539 54.926 18.862-14.015 27.05-33.752 35.187-56.351C154.631 51.155 144.412 34.368 128 22.78zm256 0c-16.412 11.587-26.631 28.374-36.65 39.778 8.137 22.599 16.325 42.336 35.187 56.351 16.456-14.057 21.495-34.863 27.54-54.926C403.821 50.381 395.1 33.722 384 22.781zM222.23 46.104c-11.546 2.749-24.948 7.229-37.04 12.68-8.622 28.9-21.924 55.363-45.965 74.734l16.55 177.107-19.933-8.438-14.61-167.787c-16.163-16.006-28.001-43.023-38.39-71.285-3.545-2.304-7.083-4.15-10.621-5.424 6.237 82.926 25.341 186.732 47.006 274.592 2.544-1.159 5.746-2.4 8.724-3.459 29.464 7.318 56.995 29.357 81.848 53.067C192 272 256 160 222.23 46.104zm67.54 0C256 160 320 272 302.2 381.89c24.853-23.71 52.384-45.75 81.848-53.067 2.978 1.06 6.18 2.3 8.724 3.46 21.665-87.86 40.77-191.667 47.006-274.593-3.538 1.274-7.076 3.12-10.62 5.424-10.39 28.262-22.228 55.28-38.391 71.285l-14.61 167.787-19.933 8.438 16.55-177.107c-24.04-19.37-37.343-45.834-45.964-74.735-12.093-5.45-25.495-9.93-37.041-12.68zM129.004 347.83c-13.31 5.672-27.915 18.355-33.014 34.666 23.725 4.679 52.808 18.407 75.524 40.389l3.947 26.867 33.467-12.074-1.33-29.082c-19.75-28.701-51.073-52.92-78.594-60.766zm253.992 0c-27.52 7.846-58.843 32.065-78.594 60.766l-1.33 29.082 33.467 12.074 3.947-26.867c22.716-21.982 51.8-35.71 75.524-40.389-5.099-16.311-19.704-28.994-33.014-34.666zM90.69 399.703l-52.257 39.272c-10.312 15.251-12.923 32.609-8.657 47.158 52.559 9.293 88.252-3.287 129.043-25.838l-4.275-29.084c-14.703-15.135-33.665-26.354-63.854-31.508zm330.622 0c-30.189 5.154-49.151 16.373-63.854 31.508l-4.275 29.084c40.791 22.55 76.484 35.131 129.043 25.838 4.266-14.55 1.655-31.907-8.657-47.158l-52.257-39.272z',    // ski-boot: 靴子

    // === 首饰 ===
    necklace: 'M256 17.12c-80.055 0-146.96 11.46-146.96 86.294 3.176 46.31 27.865 48.73 47.546 87.525 33.323 65.317 26.562 70.923 43.5 108.67 1.202 2.678 2.27 5.576 3.26 8.61 9.382 2.25 18.562 3.807 26.664 3.973l2.008-4.035-41.237-90.95c-23.33-59.194-65.534-81.684-65.303-112.478.303-40.477 28.157-69.41 129.843-68.84 105.162.587 130.883 27.404 132.082 68.973.612 21.207-44.356 58.01-64.32 115.63l-47.756 91.66c10.88-.37 23.584-3.116 36.098-6.678.71-1.71 1.687-3.282 2.213-4.96 12.574-40.15 12.044-45.83 43.636-107.757 21.512-38.208 40.718-48.8 45.686-89.344 0-74.833-66.905-86.295-146.96-86.295zm-3.834 277.737L237.834 324.6c-23.02-.476-55.97-13.1-74.252-19.473 1.806 12.728 15.387 42.465 16.162 58.176l-27.592 5.732 28.225 30.58c-.227 25.06-17.045 57.838-23.74 75.438 5.747-.733 31.057-9.59 37.44-10.155L191.3 494.88l49.374-27.892c-.48-1.364-.76-2.83-.76-4.36 0-6.958 5.38-12.63 12.25-13.14 6.87.51 12.248 6.182 12.248 13.14 0 1.532-.282 2.996-.758 4.36l49.375 27.893-2.776-29.982c6.384.567 31.694 9.422 37.44 10.155-6.694-17.6-23.5-50.38-23.74-75.438l28.224-30.58-27.592-5.732c.776-15.71 14.36-45.448 16.164-58.176-18.283 6.375-51.23 19-74.252 19.473l-14.332-29.743zm-75.957 24.247c15.53 6.215 39.34 14.43 56.194 14.992l-4.925 8.54c4.984 1.897 8.522 6.618 8.522 12.245 0 7.295-5.98 13.2-13.322 13.2-6.6 0-12.032-4.79-13.07-11.05l-19.952 4.18c-.7-11.076-8.67-30.437-13.45-42.106zm151.913 0c-4.78 11.67-12.75 31.03-13.45 42.107l-19.95-4.18a13.236 13.236 0 0 1-13.07 11.05c-7.343 0-13.323-5.905-13.323-13.2 0-5.626 3.538-10.345 8.524-12.243l-4.924-8.54c16.854-.562 40.66-8.778 56.193-14.993zm-75.955 35.242 10.922 18.93c-2.318.885-3.916 3.058-3.916 5.675 0 3.394 2.773 6.152 6.19 6.152 3.07 0 5.577-2.166 6.06-5.077l26.71 5.555-18.187 19.71c-1.13-1.54-2.988-2.448-5.05-2.448-3.416 0-6.188 2.7-6.188 6.092 0 3.392 2.772 6.152 6.186 6.152.7 0 1.332-.142 1.958-.36l3.093 26.758-22.92-10.392c.227-.634.254-1.26.254-1.973 0-3.045-2.194-5.5-5.112-5.974-2.916.476-5.115 2.93-5.115 5.973 0 .713.02 1.335.254 1.972l-22.918 10.392 3.092-26.757c.626.198 1.26.36 1.956.36 3.415 0 6.187-2.76 6.187-6.153s-2.77-6.092-6.188-6.092c-2.063 0-3.92.912-5.05 2.45l-18.184-19.712 26.707-5.555c.48 2.912 2.993 5.077 6.063 5.077 3.415 0 6.187-2.76 6.187-6.15 0-2.62-1.596-4.792-3.914-5.675l10.922-18.93zm50.93 51.252-.04.05c4.358 0 8.262 1.917 10.796 4.9l.085-.087c.02.086.055.144.083.257 1.818 2.213 2.905 4.983 2.905 8.002 0 .616-.057 1.2-.114 1.792 4.52 14.428 8.95 30.55 12.565 39.3-2.733-.348-17.238-3.936-20.142-4.242l-2.78-23.89a13.45 13.45 0 0 1-4.292.718c-7.343 0-13.26-5.904-13.26-13.2 0-4.79 2.542-8.975 6.377-11.288.022-.022.113-.02.113-.084.114-.113.298-.142.442-.256.37-.226.744-.412 1.135-.6a14.33 14.33 0 0 1 6.125-1.372zm-101.823.05c2.214 0 4.27.5 6.125 1.375.394.17.767.38 1.135.598.142.114.303.144.442.257.022.022.113.02.113.084 3.834 2.314 6.377 6.498 6.377 11.29 0 7.295-5.916 13.2-13.258 13.2-1.5 0-2.95-.254-4.296-.716l-2.78 23.89c-2.903.304-17.41 3.893-20.14 4.24 3.615-8.75 8.046-24.87 12.565-39.3-.115-.59-.115-1.173-.115-1.79 0-3.02 1.09-5.79 2.905-8.004.02-.085.055-.143.084-.256l.086.086c2.533-2.982 6.438-4.9 10.796-4.9l-.04-.052z', // necklace: 项链
    bracelet: 'M102.6 34.33c-7.03 7-19.03 19.24-32.07 34.6 25.53 3.3 56.47 11.09 84.97 19.76 18.8 5.72 36.4 11.81 50.2 17.41 7 2.8 13 5.5 17.9 7.9 4.9 2.5 8.4 4.4 11.6 7.6l-12.6 12.8c-.1-.1-3-2.2-7.2-4.3-4.1-2.1-9.8-4.6-16.4-7.3-13.2-5.3-30.4-11.3-48.7-16.9-32.4-9.84-68.89-18.34-93.24-20.24-9.14 12.07-17.4 24.64-22.72 35.84 63.22 13.9 134.16 40.1 173.46 79.3l3.4 3.4-1 4.8s-3 15.4-3 33.8 3.8 38.8 13.5 48.5c9.7 9.8 30.2 13.6 48.6 13.6 18.4 0 33.8-3 33.8-3l4.8-1 3.4 3.4c39.2 39.3 65.4 110.1 79.3 173.4 11.2-5.3 23.7-13.6 35.8-22.7-1.9-24.4-10.3-60.8-20.2-93.1-5.6-18.4-11.6-35.6-16.9-48.8-2.7-6.6-5.2-12.3-7.3-16.4-2.1-4.2-4.2-7.1-4.3-7.2l12.8-12.6c3.2 3.2 5.1 6.7 7.6 11.6 2.4 4.9 5.1 10.9 7.9 17.9 5.6 13.8 11.7 31.4 17.4 50.2 8.6 28.4 16.4 59.4 19.7 85 15.4-13.1 27.6-25.1 34.6-32.1-12.7-64.7-26.1-151.4-62.6-212.2l-1.8-3 .7-3.4s3-15.4 3.1-33.8c0-8.3-.8-17-2.5-25 1.6 11-.2 23.4-4.4 36-7.6 22.8-23.4 47.5-45.6 69.8-22.3 22.2-47 38-69.8 45.6-22.8 7.6-45.2 7.3-59.4-6.9-14.1-14.1-14.5-36.6-6.8-59.3 7.5-22.8 23.3-47.5 45.6-69.8 22.3-22.3 46.9-38.1 69.8-45.6 12.3-4.19 24.6-5.97 35.4-4.51C371.6 95.74 363.1 95 355 95c-18.4 0-33.8 3.06-33.8 3.06l-3.5.68-2.9-1.79c-60.9-36.55-147.5-49.9-212.2-62.62zM371.9 115c-6.4-.1-13.9 1.2-22.3 4-14.2 4.7-30.3 13.7-46 26.3 5.1-3.1 10.2-5.7 15.2-7.8 7.9-3.2 15.4-5.1 22.5-5.2 7.2 0 14.5 2 19.7 7.3 1.7 1.7 3 3.5 4.1 5.5-9-3.9-19.5-1.8-26.4 5.1-9.4 9.4-9.4 24.6 0 34 5.3 5.2 12.6 7.7 20 6.8-6.8 13-17 26.6-29.9 39.4-15.9 16-33 27.8-48.6 34.3-7 2.9-13.7 4.7-20.2 5 7.6 1.5 17.4.6 29.1-3.3 19.4-6.4 42.2-20.7 62.7-41.3 20.6-20.6 34.9-43.3 41.3-62.7 6.4-19.3 4.8-33.7-2.5-40.9-4.1-4.1-10.5-6.4-18.7-6.5zM30.64 135.9c-.48 5.1.53 12.6 4.04 22.1 5.19 14.2 15.06 32.1 28.35 51.7C89.6 249 129.7 295.6 173.1 338.9c43.3 43.4 89.9 83.5 129.2 110.1 19.6 13.3 37.5 23.1 51.7 28.3 9.5 3.5 17 4.5 22.1 4-5.1-23.3-12.1-47.8-20.7-71.2-49.3-29.2-92.9-61.9-131.9-99.1-4.7-2.5-9.2-5.6-13.1-9.5a50.9 50.9 0 0 1-9.5-13.2c-37.2-38.9-69.8-82.5-99-131.7-23.36-8.7-47.92-15.7-71.26-20.7zM130 168c19.1 30.3 39.7 58.2 62 84-.2-4-.3-8-.3-11.8 0-15.7 1.7-26.8 2.6-32.2-16.1-15-38.7-28.5-64.3-40zm174 149.7c-5.4.9-16.5 2.6-32.2 2.6-3.8 0-7.8-.1-11.9-.4 25.9 22.4 53.8 43 84.1 62.1-11.5-25.5-25-48.2-40-64.3z', // power-ring: 手镯/力量戒指
    ring: 'M247.1 42c-1.4 3.19-3.3 6.09-5.5 8.64-4.2 4.77-9.4 8.71-15 12.08-8.2 4.94-17.1 8.67-25.6 10.32v53.26c4.2-1.3 8.4-2.4 12.7-3.4 10.5-11.6 25.5-18.9 42.3-18.9 16.8 0 31.8 7.3 42.3 18.9 4.3 1 8.5 2.1 12.7 3.4V73.04c-8.5-1.65-17.4-5.38-25.6-10.32-5.6-3.37-10.8-7.31-15-12.08-2.2-2.55-4.1-5.45-5.5-8.64zm8.9 80c-21.6 0-39 17.4-39 39s17.4 39 39 39 39-17.4 39-39-17.4-39-39-39zm-54.7 23.2C135.9 167.8 89 229.9 89 303c0 92.3 74.7 167 167 167s167-74.7 167-167c0-73.1-46.9-135.2-112.3-157.8 1.5 5 2.3 10.3 2.3 15.8 0 9-2.1 17.5-5.8 25 45.2 20.1 76.8 65.5 76.8 118 0 71.1-57.9 129-129 129-71.2 0-129-57.9-129-129 0-53.2 32.4-99 78.5-118.7-3.5-7.4-5.5-15.6-5.5-24.3 0-5.5.8-10.8 2.3-15.8zm13.7 55.3c-4.9 1.8-9.5 4-14 6.5v10.3c7.4 1.9 14 6 19.4 11.3 5.3 5.4 9.4 12 11.3 19.4h48.6c1.9-7.4 6-14 11.3-19.4 5.4-5.3 12-9.4 19.4-11.3v-9.2c-4.6-2.7-9.5-5.1-14.5-7.1-10.3 10.5-24.7 17-40.5 17-16.1 0-30.7-6.7-41-17.5z', // door-ring-handle: 戒指

    // === 道具 (按类型×品质, 5类型×7品质=35图标) ===
    // 品质顺序: 普通, 精良, 稀有, 卓越, 传说, 史诗, 神话
    // 类型: potion(消耗品), material(材料), quest(任务物品), unique(唯一物品), box(杂物)
    // === 消耗品 (potion) ===
    'potion_\u666E\u901A': 'm381.7 27-14.5 20.4 49.5 35.1 14.5-20.3L381.7 27zm-57.4 12.3L310.2 60l111.3 76.2 14.1-20.7-111.3-76.2zM317 92.7l-69.9 82.8c-10.3-2.1-20.9-3.2-31.8-3.2-86.8 0-157.25 70.5-157.25 157.3C58.05 416 128.5 487 215.3 487s157.3-71 157.3-157.4c0-37.8-13.4-72.5-35.6-99.6l51.4-86.9L317 92.7zm7.4 39 29.5 19.5-46.5 78c26.1 23.9 42.5 58.2 42.5 96.4 0 72-58.5 130.4-130.6 130.4-72 0-130.55-58.4-130.55-130.4 0-72.1 58.55-130.6 130.55-130.6 22.6 0 43.9 5.8 62.5 15.9l42.6-79.2zm-31.5 180.5c-47.3-.7-126.2 58.3-178.3 13.5.1 57.7 47 104.3 104.7 104.3 56.1 0 102-44 104.6-99.5-7-13.2-17.8-18.1-31-18.3zm-11.5 23.3c5.1-.1 9.7 1.5 12.7 5 6.9 7.9 3.2 22.4-8.3 32.4-11.4 10-26.3 11.7-33.2 3.8-6.9-7.9-3.2-22.4 8.2-32.4 6.5-5.6 14-8.6 20.6-8.8zm-56.5 49.1c1.2 0 2.4.1 3.7.3 9.9 1.5 17.2 8.2 16.2 15.1-1 7-9.8 11-19.8 10-9.9-2-17.2-8-16.2-15.3.9-6 7.7-10.1 16.1-10.1z',   // round-potion
    'potion_\u7CBE\u826F': 'M94.055 21.9 18.998 96.96l42.727 23.6-26.98 26.952L142.35 212.39c-40.443 70.148-30.72 161.07 29.2 220.958 71.605 71.606 187.737 71.587 259.356 0 71.62-71.587 71.642-187.654.037-259.22-59.915-59.878-150.896-69.57-221.084-29.177L144.95 37.415l-8.44 8.432-18.588 18.57L94.055 21.9zm47.224 45.598 62.337 103.275 8.098-5.248c44.21-28.663 99.014-34.044 147.166-16.078-1.16-.026-2.328-.04-3.503-.04-38.988 0-70.594 14.807-70.594 33.073 0 18.27 31.606 33.075 70.594 33.075 31.53 0 58.225-9.684 67.287-23.05 15.942 17.34 27.492 37.224 34.65 58.253-7.76-3.387-18.28-6.706-30.902-9.563-31.383-7.1-75.547-11.615-124.305-11.615-48.757 0-92.92 4.514-124.304 11.615-13.71 3.102-24.997 6.75-32.893 10.438a163.85 163.85 0 0 1 18.018-37.383l5.263-8.104-103.33-62.3 13.894-13.88 46.937 25.923 27.914-27.915-26.18-46.635 13.855-13.842zm-1.087 201.287c.482.28.982.56 1.506.84 7.89 4.22 20.41 8.487 36.103 12.037 31.383 7.1 75.547 11.615 124.304 11.615 48.758 0 92.922-4.514 124.305-11.615 15.687-3.55 28.203-7.813 36.094-12.033a164.248 164.248 0 0 1 2.746 17.643c-9.432 4.277-21.204 7.893-35.074 11.032-33.205 7.513-78.27 12.037-128.07 12.037-49.802 0-94.866-4.524-128.07-12.037-14.67-3.32-27-7.17-36.69-11.776a164.503 164.503 0 0 1 2.845-17.745z',   // potion-ball
    'potion_\u7A00\u6709': 'M104.2 27.37v56.5h306.1v-56.5H104.2zm19.7 75.13c-.8 5.4-2 8.8-3.3 11.1-2.1 3.8-4.6 5.5-9 8.6-4.4 3.1-10.5 7.8-14.66 16.1-4.15 8.3-6.32 19.5-6.32 36.3V426c0 32.3 26.38 58.6 58.68 58.6h213.5c32.3 0 58.6-26.3 58.6-58.6V174.6c0-17.6-2-29.1-5.8-37.8-3.9-8.5-9.8-13.6-14.1-16.7-4.4-3.2-6.6-4.6-8.5-7.9-1.1-2-2.2-5-2.9-9.7h-18.8c.9 7.9 2.7 14 5.4 18.9 4.2 7.2 10 10.9 13.7 13.7 3.7 2.7 5.8 4.2 8.1 9.2 2.2 5.2 4.2 14.2 4.2 30.3V426c0 22.5-17.6 40-39.9 40H149.3c-22.4 0-39.9-17.5-39.9-40V174.6c0-15.1 2.1-23.4 4.3-28 2.3-4.6 4.7-6.3 8.8-9.3 4.1-2.8 10.1-7 14.4-14.6 2.9-5.2 4.8-11.7 5.8-20.2h-18.8zM278.8 113c-49.7.6-104.1 37.5-114.2 62.9-15.8 40-25.1 119.5 12.6 124.1 16.8 2 42.1-14.4 34.2 27.6-2.6 13.9 53.8 5.9 51.2 17.6-9.1 41-72.8 93.2-56.6 94.3 30.7 2.1 129.9-16.6 111.6-63.7-13.7-35.5 17.7-39 37.8-47 16.6-6.6-2-48-32.1-75.3-31.7 8.1-39.7 19.6-55.3 31.8 0 0 3.8-44.3 20.8-52.1 2-.9 4.2-1.3 6.7-1.3 6-.1 13.1 2.2 19.8 5.2 30.8-30.9 32.5-92.8 13.1-108.3-14.4-11.5-31.7-16-49.6-15.8zm-5 19.3c.4 0 .7 0 1 .2 5.4 3.3-1.3 31.8-7.3 46.2-5.6 13.6-21.5 37.5-26 35.6-6.9-2.9-9.6-34.4-3.2-49.8 5.8-14 29.2-32.2 35.5-32.2zm24.8 6.5c3.8.3 15.4 11.2 19.1 19 4.3 9.1 3.3 38.9 2.2 41.4-1.2 2.8-14.1-2-18.3-7-9.2-10.7-7.4-51.6-3.6-53.3.2-.1.4-.1.6-.1z',   // bottled-shadow
    'potion_\u5353\u8D8A': 'm252.875 24.25-11.53 42.906 141.218 37.875 11.5-42.905L252.875 24.25zm.78 65.563-6.843 25.468-18.375-4.936c-42.78-11.464-87.073 13.496-98.562 56.375L80 352.843c-11.49 42.88 14.12 87.232 57 98.72l143.438 38.436c42.88 11.49 86.63-14.376 98.093-57.156l49.876-186.156c11.462-42.78-13.752-86.44-56.53-97.907v-.03l-19.032-5.094 6.812-25.437-18.03-4.845-9.25 34.5-2.407 9 .124.03c-9.833 28.888 56.393 96.208 82.312 64.69a62.889 62.889 0 0 1-2.03 20.28l-2.75 10.22h-45.72c9.88 13.787 13.913 32.493 7.656 53.155-9.313 30.756-36.22 45.28-62.687 58.125-26.467 12.846-53.43 24.8-70.28 47.97L222.687 430.5 219.78 407c-3.545-28.56-21.868-51.723-38.78-75.813-8.456-12.044-16.508-24.29-21.406-37.968-4.487-12.53-6.085-26.434-2.563-41.126h-30.686l21.594-80.563c8.87-33.105 42.48-52.054 75.687-43.155l27.406 7.344 9 2.436 2.44-9.03 9.25-34.47-18.064-4.844zM217.47 220.188c-17.402.35-34.707 10.976-41.44 33.25-3.707 12.27-2.716 22.65 1.157 33.468 3.874 10.817 10.928 21.855 19.125 33.53 13.337 18.998 29.728 39.8 37.782 65.69 19.37-18.71 43.527-29.34 64.594-39.563 25.93-12.587 46.112-23.974 53-46.72 7.507-24.79-2.893-40.962-19.344-49-16.45-8.037-39.098-6.47-56.156 10.5l-11.907 11.844-3.81-16.375c-5.908-25.504-23.357-36.304-41.314-36.625-.56-.01-1.126-.01-1.687 0z',   // heart-bottle
    'potion_\u4F20\u8BF4': 'M414.875 20.625 408.28 27.5l-6.155 6.375 72.47 72.47L481.06 100l6.72-6.594-6.688-6.656-59.47-59.406-6.75-6.72zm-42.438 10L339.47 63.563 442.874 166.97 475.813 134 372.438 30.625zM219.22 88.875c-1.15 0-2.29.013-3.44.03-50.362.818-100.432 20.43-138.874 58.845-78.645 78.614-78.63 206.058.03 284.688 78.665 78.63 206.195 78.65 284.845 0 66.53-66.5 76.702-167.79 30.595-245.157l22.375-22-13.22-13.218-27.467 27-5.438 5.344 4.156 6.406c29.643 45.634 36.865 101.44 21.626 152-16.766-1.182-31.593-14.78-36.125-34-3.035-12.897-1.504-26.806 4.658-37.156-39.524 16.293-51.447 45.442-41.813 89.813-38.003 5.345-33.94-43.066-58.125-57.97-1.747 40.85-49.1 68.87-73.03 40.22-23.55-28.187 3.92-67.758 39-60.44-34.632-28.662-65.7-26.033-97.532 4.626 4.97-28.496 15.814-46.957 35.593-57.28C102.417 235.333 56.08 279.655 41.376 332c-14.042-59.465 2.182-124.513 48.72-171.03 26.516-26.5 59.07-43.166 93.186-50-1.638 2.04-2.81 4.325-3.468 6.78-5.217 19.473 24.254 44.27 65.813 55.406 41.56 11.136 79.47 4.38 84.688-15.094 1.552-5.795-.005-12.072-4-18.312l4.187-4.344 26.656-27.72-13.25-13.25-21.812 22.69c-31.632-18.792-67.267-28.222-102.875-28.25zM249 209.03c-19.79.31-43.318 10.84-66.313 34.5 51.676-15.715 93.58-10.627 113.094 42.22 10.9-45.567-11.252-76.12-44.874-76.72a60.55 60.55 0 0 0-1.906 0z',   // fire-bottle
    'potion_\u53F2\u8BD7': 'M257.95 17.127c-19.323.186-39.152 5.737-49.462 16.437l4.494 25.288-18.836.13 3.756 12.04 12.84 41.165c1.466 31.346-8.624 56.45-23.828 79.997-18.854 29.198-45.987 55.144-67.662 83.957-11.56 15.367-15.767 33.277-13.285 50.57 2.48 17.29 11.322 33.89 24.795 48.257 26.945 28.736 72.624 49.044 128.345 48.654 52.815-.366 98.06-21.347 125.3-50.313 13.62-14.484 22.82-31.095 25.603-48.434 2.78-17.34-1.278-35.385-13.15-50.678h.003c-22.132-28.513-49.724-54.076-69.088-83.01-15.9-23.76-26.513-49.206-25.107-81.374l15.228-51.68-17.6.12 4.09-25.357c-8.29-10.77-27.11-15.952-46.435-15.766zm34.905 59.863-6.582 22.336c-22.502 10.67-41.278 9.862-59.775.617l-7-22.447 73.357-.506zm-8.765 43.49c1.27 31.477 12.715 58.028 28.152 81.096 7.37 11.013 15.604 21.332 24.076 31.254-20.758-5.694-49.388-9.355-80.85-9.355-28.173 0-54.063 2.94-74.077 7.64 7.483-9.18 14.71-18.707 21.223-28.793 14.953-23.156 25.9-49.698 26.768-80.96 17.122 5.656 35.656 5.724 54.71-.882zm75.58 138.756c4.275 4.785 8.483 9.543 12.516 14.285-7.27 4.73-16.44 8.51-27.293 11.732-23.45 6.96-54.792 11.053-89.426 11.053s-65.977-4.094-89.426-11.053c-8.803-2.613-16.478-5.602-22.95-9.158 3.992-4.87 8.175-9.76 12.424-14.672 4.372 2.06 9.703 4.094 15.843 5.916 20.964 6.22 50.975 10.28 84.11 10.28 33.136 0 63.146-4.06 84.11-10.28 8.31-2.466 15.157-5.314 20.093-8.102zM102.04 364.234c-50.154 13.628-82.55 33.813-82.55 56.204 0 41.017 106.522 74.35 237.696 74.35 131.173 0 237.697-33.333 237.697-74.35 0-22.31-32.12-42.578-81.965-56.204 17.23 8.88 27.518 19.25 27.518 30.444 0 32.13-82.31 58.545-183.248 58.545-100.94 0-182.663-26.418-182.663-58.545 0-11.255 10.11-21.535 27.518-30.444h-.004z',   // standing-potion
    'potion_\u795E\u8BDD': 'm192 17.65 16 34h96l16-34zm-9 53v51.95h32v22.2c-19.3-9-42.6-8.2-55-8.2-50.5 0-82.1 21.9-99.5 48-17.4 26.1-21.5 55.5-21.5 73 0 52.5 38.6 94.4 83.3 131C167 425.1 219 457.3 249.6 488l6.4 6.3 6.4-6.3c30.6-30.7 82.6-62.9 127.3-99.4 44.7-36.6 83.3-78.5 83.3-131 0-17.5-4.1-46.9-21.5-73s-49-48-99.5-48c-12.4 0-35.7-.8-55 8.2v-22.2h32V70.65zm18 18h110v15.95H201zm32 33.95h46v60.7l15.4-15.3c11.7-11.8 41.6-13.4 57.6-13.4 45.5 0 69.9 18.1 84.5 40 14.6 21.9 18.5 48.5 18.5 63 0 43.5-33.4 81.7-76.7 117-40.7 33.4-89 63.5-122.3 94.7-33.3-31.2-81.6-61.3-122.3-94.7-43.3-35.3-76.7-73.5-76.7-117 0-14.5 3.9-41.1 18.5-63s39-40 84.5-40c16 0 45.9 1.6 57.6 13.4l15.4 15.3zm-41 71c-64 0-80 48-80 80 0 64 80 96 144 144 64-48 144-80 144-144 0-32-16-80-80-80-32 0-48 0-64 48-16-48-32-48-64-48zm125.7 14.6c3.6-.1 5.9.3 5.8.6-16.5 7.3-33.9 24.4-44.6 41.7 0 0-3.2-17.7 9.9-31.9 7.4-8.1 21.1-10.3 28.9-10.4zM192 209.6c-24 21.5-41.3 58.2-47.2 90.4 0 0-19.5-23.7-7.7-53.4 9.8-24.5 50.1-36.5 54.9-37z',   // health-potion
    // === 材料 (material) ===
    'material_\u666E\u901A': 'm209.875 44.156-182 106.47 119.625 54.31 148.344 11.72 41.97-24.312 17.342 11.562L309 230.656V379.53l53.563-14.624-64.625 51.97-110.875-59.626-2.157-1.53-71.28 6.56 75.936-31.967 100.75 52.125v-147.5l-145.906-11.5-1.625-.125-1.5-.688-121.093-55V391.47L44 423.186l82 20.97 21.875-21.282 11.156 29.72 131.282 33.592V434l4.25 2.28 5.47 2.94 4.812-3.908L309 431.97v52.155L491.375 377.78v-96.405L466.78 269.47l24.595-38.75V125l-90.25 52.28-1.094 34.095-88-58.688 84.97 5.375L476.5 112 291.562 64.937l1.625.563-64.406 5.78 5.345-20.936-24.25-6.188z',   // stone-block
    'material_\u7CBE\u826F': 'm344.578 493.54-117.214-2.024L118.9 338.536l14.355-51.353 35.264 9.38 40.145 42.033-17.467-59.874 23.836-35.358-42.748-104.034 43.165-79.45 72.434 22.468 46.26 80.46-29.474 5-38.478-35.017 22.568 48.064-.672 37.364-26.09 18.224 34.95 1.284 47.145 23.835 28.75-27.874 38.488 19.057 10.647 37.578-18.97-13.784-78.166 39.967-44.983-15.39 5.86-27.153-42.766 3.274 23.573 11.913-9.49 22.943 58.037 31.285 20.34 79.423-15.45 34.73 29.397-20.36 66.83-9.438-71.61 65.81zm-158.524-3.538-53.48-2.296 27.663-64.006 34.38 49.695-8.563 16.607zm-86.78-37.04-11.08-34.875-35.503-10.204 34.858-11.09 10.212-35.5 11.09 34.855 35.502 10.22-34.857 11.082-10.22 35.51zm252.983-33.208-21.565-84.228 72.042-38.99 53.683 59.322-18.665 52.23-85.495 11.666zM169.47 280.677l-59.133-15.612-20.298-69.16 66.064-37.45 36.94 84.126-23.573 38.097zm172.106-38.972-38.385-19.66 1.574-38.86 43.607-9.917 26.753 39.296-33.547 29.14zm58.845-47.23-14.234-45.425-46.14-13.46 45.41-14.262 13.46-46.132 14.252 45.41 46.14 13.478-45.41 14.235-13.477 46.156zM327.01 124.9l-28.666-56.762-28.972-7.96 22.645-41.718 29.312 14.278 17.84 59.542-12.16 32.62z',   // ore
    'material_\u7A00\u6709': 'm253.8 15.56-79.9 84.11 2.3 58.83 50.6 36.2 31.9 182 10.8-26.9 11.8-235.4 18.7 1-9.1 181 28.3-70.8 8.2-108 .9-17.93zm139 50.57-46.6 50.77-3.9 51.1 10.6-26.2 30.4-13.7c3.2-20.6 6.3-41.3 9.5-61.97zm60.3 51.17-85.7 38.4-102.6 255.9 14.6 83.3h7.8l147.6-293.1 16.7 8.4-143.4 284.7h24.4l146.6-291.8zm-340.2 18.9-54.11 99.1 69.11 259.6h93.6l-51.1-274.8 18.3-3.4 51.8 278.2h19.9l-50.7-289.4zm358.3 260.4-65.8-5.2-49.8 99.2 69.8-36.7zm-435.96-28 42.47 126.7h30.99L80.6 389.9z',   // crystal-growth
    'material_\u5353\u8D8A': 'M144.2 19.03c-10.7 0-20.3 5.36-26.1 13.52-14.1-1.15-28.27-.24-41.2 3.44-5.9-6.63-14.5-10.81-24-10.81-17.6 0-32.1 14.49-32.1 32.12 0 9.8 4.5 18.62 11.5 24.53-2 10.17-1.9 19.47-.2 27.97-8.1 5.8-13.3 15.3-13.3 25.9 0 17.6 14.5 32.1 32.1 32.1 8.1 0 15.6-3 21.2-8.1 4.7 3.1 9.4 6 14.3 8.9-.3 1.5-.4 3.1-.4 4.7 0 17.6 14.5 32.1 32.1 32.1 5.7 0 11.1-1.5 15.7-4.2 3.7 3.5 7 7.2 10 11.1-5.7 5.8-9.2 13.7-9.2 22.4 0 15.2 10.8 28 25 31.3-.3 7-1.2 14.6-2.9 22.9-7.7 7.6-12.5 18.2-12.5 29.8 0 11.4 4.6 21.8 12 29.4l-13.4 113.3 24.7-36.3c3.4-28.2 6.8-57 9.6-81.2 11.9-5.4 21.6-10 32.4-14.8 27.1 11.4 51.2 22.2 75.2 32.3l41.2-2-97.7-42.1c-.4-12.8-6.7-24.2-16.1-31.6 6.1-12.4 12.5-22.5 19.5-30.7 3.8 1.7 8.1 2.6 12.6 2.6 17.6 0 32.1-14.5 32.1-32.1 0-.9 0-1.8-.1-2.6 7.3-3 14.9-5.6 22.8-8.1 5.7 8.9 15.7 14.8 26.9 14.8 17.7 0 32.1-14.5 32.1-32.2v-.7c7.5-2.7 15.1-5.9 22.8-9.5 5.9 6.9 14.7 11.4 24.4 11.4 17.6 0 32.1-14.5 32.1-32.2 0-4.8-1.1-9.5-3.1-13.7 6.4-5.3 12.9-11.5 17.7-17.6 2.9.9 6 1.3 9.2 1.3 17.6 0 32.1-14.5 32.1-32.1 0-17.1-13.6-31.26-30.5-32.09-11-16.49-34.3-24.49-49.5-20-5.9-7.82-15.3-12.91-25.7-12.91-17.7 0-32.2 14.5-32.2 32.13 0 2.67.4 5.29 1 7.78-4.6 1.48-9.3 2.69-14.2 3.69-4.7-11.96-16.4-20.5-29.9-20.5-14.3 0-26.4 9.4-30.6 22.28-8.1-.99-16.7-2.39-23.7-3.81-.6-17.08-14.8-30.88-32.1-30.88-10.5 0-20 5.2-25.8 13.16-8.2-3.29-16.1-6.82-23.7-10.56v-1.44c0-17.63-14.5-32.12-32.1-32.12zm0 18.67c7.5 0 13.4 5.91 13.4 13.44 0 7.53-5.9 13.44-13.4 13.44s-13.5-5.91-13.5-13.44c0-7.53 6-13.44 13.5-13.44zm-91.3 6.16c7.6 0 13.5 5.91 13.5 13.44 0 7.53-5.9 13.43-13.5 13.43-7.5 0-13.4-5.9-13.4-13.43 0-7.53 5.9-13.44 13.4-13.44zm59.2 7.09v.19c0 17.63 14.5 32.13 32.1 32.13 10.5 0 19.9-5.12 25.8-13 7.6 3.72 15.6 7.25 23.7 10.53v1.28c0 17.63 14.5 32.12 32.1 32.12 11.5 0 21.6-6.1 27.3-15.25 10.1 1.85 19.1 3.65 28.2 4.55 4 13.3 16.3 23.1 30.9 23.1 15.1 0 27.9-10.7 31.2-24.9 7.9-1.5 15.5-3.5 22.9-6.15 5.7 4.95 13.1 8.05 21.2 8.05 17.6 0 32.1-14.55 32.1-32.18v-1.75c10.2-1.39 18.6 2.07 23.9 7.81-8.7 5.77-14.6 15.65-14.6 26.82 0 7.8 2.8 14.8 7.5 20.5-4.7 5.5-9.6 9.7-14.7 14.1-4.8-2.9-10.5-4.6-16.5-4.6-17.6 0-32.1 14.5-32.1 32.1 0 1.3.1 2.5.2 3.8-7.1 3.3-14.2 6.2-21.2 8.8-5.8-8.3-15.4-13.7-26.2-13.7-17.4 0-31.8 14.2-32.1 31.6-8.2 2.5-16.3 5.5-24.3 8.9-5.9-7.5-15.1-12.4-25.3-12.4-17.6 0-32.1 14.4-32.1 32.1 0 6.6 2 12.8 5.5 17.9-8.1 9.4-15.6 20.7-22.4 34.3-6.1-1.2-12.2-1.4-17.8 0 .5-4.5.8-8.9.8-13 12-4.7 20.6-16.4 20.6-30 0-17.6-14.5-32.1-32.1-32.1-2.2 0-4.3.2-6.3.6-4.1-5.7-8.7-10.8-13.6-15.5 2.2-4.4 3.4-9.3 3.4-14.4 0-17.7-14.5-32.1-32.1-32.1-9.3 0-17.7 4-23.6 10.4-4.3-2.7-8.5-5.3-12.5-7.9.7-2.6 1-5.2 1-8 0-17.6-14.5-32.1-32.1-32.1-.5 0-1 0-1.5.1-.6-4.35-.4-9.07.5-14.43 1 .1 2 .15 3 .15 17.7 0 32.2-14.49 32.2-32.12 0-1.38-.1-2.76-.3-4.09 9.13-2.16 18.4-2.75 27.3-2.26zm275.4 7.04c7.5 0 13.4 5.9 13.4 13.43 0 7.53-5.9 13.44-13.4 13.44-7.6 0-13.5-5.91-13.5-13.44 0-7.53 5.9-13.43 13.5-13.43zM225.8 68.67c7.6 0 13.4 5.88 13.4 13.41s-5.8 13.43-13.4 13.43c-7.5 0-13.4-5.9-13.4-13.43 0-7.53 5.9-13.41 13.4-13.41zm86.4 12.41c7.5 0 13.4 5.87 13.4 13.4 0 7.62-5.9 13.52-13.4 13.52-7.6 0-13.5-5.9-13.5-13.52 0-7.53 5.9-13.4 13.5-13.4zm148.9 9.78c7.5 0 13.4 5.91 13.4 13.44 0 7.6-5.9 13.4-13.4 13.4-7.6 0-13.4-5.8-13.4-13.4 0-7.53 5.8-13.44 13.4-13.44zM50.9 122.2c7.5 0 13.5 6 13.5 13.5s-6 13.5-13.5 13.5-13.4-6-13.4-13.5 5.9-13.5 13.4-13.5zM405.2 153c7.5 0 13.5 5.9 13.5 13.4 0 7.6-6 13.5-13.5 13.5s-13.4-5.9-13.4-13.5c0-7.5 5.9-13.4 13.4-13.4zm-287.1 6.8c7.5 0 13.5 5.9 13.5 13.5 0 7.5-6 13.4-13.5 13.4s-13.4-5.9-13.4-13.4c0-7.6 5.9-13.5 13.4-13.5zM325.9 184c7.6 0 13.4 5.9 13.4 13.4 0 7.6-5.8 13.5-13.4 13.5-7.5 0-13.4-5.9-13.4-13.5 0-7.5 5.9-13.4 13.4-13.4zm-81.7 28.1c7.5 0 13.4 5.8 13.4 13.4 0 7.5-5.9 13.4-13.4 13.4s-13.4-5.9-13.4-13.4c0-7.6 5.9-13.4 13.4-13.4zm-77.5 9.1c7.5 0 13.4 6 13.4 13.5s-5.9 13.4-13.4 13.4-13.4-5.9-13.4-13.4 5.9-13.5 13.4-13.5zm19.5 74.2c8.1 1.1 17.1 5.2 20.9 12.9-20.1 7.4-29.6 10.8-43.5 16.3-1.8-10.9-.4-20.2 10-25.5 3.9-2 8.3-4.3 12.6-3.7zm23.5 54.1-15.3 7-7 59.9 52.3 3.2 23.5-47.1zm129.2 28-58.7 2.9-24.9 49.9 30.2 54.3zm-155.5 57.4-34.6 50.8 120 7.3-30.5-54.8z',   // gem-chain
    'material_\u4F20\u8BF4': 'm92.906 94.813 60.438 79.75 78.125-79.75H92.905zm189.25 0L359.25 173.5l58.688-78.688H282.155zm-25.344.843-84.718 86.47H341.53l-84.717-86.47zm177.907 7.906-58.626 78.563H494.53l-59.81-78.563zm-358.064.75-57.78 77.813h116.78l-59-77.813zm-58.5 96.5L226.562 429.22l-83.218-228.41H18.156zm145.063 0 93.593 256.844 93.593-256.844H163.22zm207.06 0L287.064 429.22l208.405-228.41H370.28z',   // cut-diamond
    'material_\u53F2\u8BD7': 'm263.563 19.063-53.875 59.562v90.063l-34.75-60.188-35.563-17.594-9.344 43.53 48.376 83.783-19.97-5.345-28.75 10.5 19.658 23.5 30.28 8.125-59.155 15.844-23.407 27.97 34.25 12.498 66.875-17.937-27.875 48.28 5.562 62.72 33.813-15.72v33.126l46.812 66.626 46.78-66.625v-72.81l21.626 68.092 35.875 27.344 13.564-43.03-32.688-102.97 42.875 11.5 26.876-13.78-17.78-20.22-64.595-17.312-.092-.25 82.25-22.03 21.125-24.064-31.97-16.406-73.656 19.75 39-67.594-3.562-55.25-58.844 18.97V78.624l-39.717-59.563zm-5.72 109.562 22.438 115.03 39.876 12.032-39.875 12.032-22.436 115.03-22.375-114.53-41.595-12.533 41.594-12.53 22.374-114.532z',   // crystal-cluster
    'material_\u795E\u8BDD': 'm258.396 21.375-17.503 64.1a19.13 19.13 0 0 0-1.782 8.05c0 10.634 8.62 19.256 19.255 19.256 10.634 0 19.256-8.62 19.256-19.255 0-.72-.045-1.426-.122-2.125h.022l-.05-.18a19.145 19.145 0 0 0-1.488-5.45l-17.586-64.395zm118.21 31.494-46.21 45.77c-6.03 3.254-10.126 9.626-10.126 16.956 0 10.633 8.622 19.254 19.255 19.254.668 0 1.327-.034 1.977-.1a149.16 149.16 0 0 1 21.6 17.875c57.872 57.872 57.87 151.418 0 209.29a149.408 149.408 0 0 1-21.594 17.868c-.65-.066-1.308-.1-1.975-.1-10.634 0-19.256 8.623-19.256 19.256 0 7.006 3.757 13.12 9.352 16.49l46.694 46.252-18.545-70.55a167.809 167.809 0 0 0 18.536-16.003l6.608-6.61-.334-.332a167.373 167.373 0 0 0 9.183-11.23l71.057 18.68-51.63-52.126a166.8 166.8 0 0 0 12.636-46.996l70.61-19.282-70.56-19.267a166.296 166.296 0 0 0-12.343-46.59l51.234-51.727-70.318 18.483a167.514 167.514 0 0 0-34.442-34.547l18.587-70.717zm-236.307.005 17.112 65.107c.218 1.76.662 3.45 1.322 5.032l.153.582a167.554 167.554 0 0 0-18.29 15.814 167.326 167.326 0 0 0-16.136 18.715L54.024 139.61l51.31 51.802a166.694 166.694 0 0 0-12.376 46.553l-70.562 19.27L92.95 276.5a166.768 166.768 0 0 0 12.595 47.105l-51.574 52.07 70.952-18.648a167.154 167.154 0 0 0 34.043 33.978 19.124 19.124 0 0 0-1.707 7.213l-16.678 63.456 48.91-48.447-.037-.08c3.86-3.52 6.297-8.575 6.297-14.21 0-10.634-8.622-19.256-19.256-19.256-.395 0-.786.015-1.176.04a149.24 149.24 0 0 1-21.506-17.81c-57.872-57.872-57.872-151.417 0-209.29a149.181 149.181 0 0 1 21.514-17.81c.39.022.782.036 1.178.036 10.634 0 19.254-8.62 19.254-19.254 0-6.22-2.963-11.736-7.54-15.256L140.3 52.875zm127.436 89.87v49.02l33.602 19.292 46.18-25.045-79.782-43.268zm-18.69.312-79.722 42.957 46.31 24.955 33.413-19.062v-48.85zM159.9 202.164v114.012l46.346-24.975v-64.063L159.9 202.164zm196.985.027-46.342 25.134v63.7l46.342 25.136V202.19zm-98.367 5.83-33.584 19.158v64.285l33.584 19.162 33.336-19.145v-64.318l-33.336-19.14zm43.082 99.416-33.864 19.445v47.056l78.24-42.432-44.376-24.068zm-86.24.084-44.495 23.976 78.182 42.127v-46.885L215.36 307.52zm43.005 94.234c-10.634 0-19.254 8.622-19.254 19.256 0 2.74.582 5.342 1.615 7.703l17.67 64.713 17.787-65.12c.57-1.39.965-2.86 1.197-4.388l.06-.23h-.026c.122-.878.207-1.767.207-2.678 0-10.634-8.62-19.256-19.255-19.256z',   // crystal-shine
    // === 任务物品 (quest) ===
    'quest_\u666E\u901A': 'M373.563 18.406c-15.616-.167-27.91 4.622-32.563 14.75-22.778 49.605-48.743 87.14-79.094 117.28a62.816 62.816 0 0 1 8.938 3.783c12.987 6.708 25.268 17.78 35.312 30.843 10.044 13.062 17.85 28.114 20.78 43.5.746 3.908 1.16 7.885 1.158 11.843 38.97-24.36 85.058-41.223 140.875-51.312 14.91-2.697 23.652-28.632 21.405-58.656l-35.156-1 30.56-24.813c-4.148-14.507-11.013-28.754-21.155-40.72-15.528-18.314-36.43-31.376-56.72-38.686L381.94 40.812l2.812-21.5c-3.875-.55-7.61-.87-11.188-.907zM246.938 166.562c-1.063.052-2.06.226-3 .47-11.976 10.254-24.61 19.597-37.938 28.28.842.33 1.67.667 2.5 1.032 14.123 6.192 27.438 17.145 38.47 30.625 13.356 16.322 23.62 36.94 25.624 57.75 10.334-10.367 21.24-19.943 32.844-28.72 4.096-6.555 4.93-14.468 3.125-23.938-2.184-11.46-8.642-24.43-17.25-35.625-8.61-11.194-19.38-20.622-29.063-25.625-6.052-3.126-11.154-4.45-15.313-4.25zm-61.907 43.282c-1.385.053-2.69.27-3.968.562-37 20.762-79.088 37.985-127.312 56 .574.042 1.14.093 1.72.156 10.627 1.156 21.076 5.008 31.155 10.875L124.313 261 108.5 293.72c5.995 5.432 11.803 11.477 17.344 18 20.76 24.434 37.964 55.865 47.094 88.092.002.01-.003.022 0 .032 2.98 10.508 5.11 20.916 6.312 31 20.99-48.438 44.38-89.26 72.344-123 7.3-21.48-2.186-48.408-19.063-69.03-9.44-11.538-20.976-20.718-31.53-25.345-5.936-2.604-11.27-3.808-15.97-3.626zm141.626 54.844c-7.31 5.05-14.462 10.51-21.437 16.312 39.16 9.26 60.953 35.722 80.655 62.156 10.464 14.04 20.598 28.11 33.125 40.688 24.19 9.147 43.17 6.38 63.906-14.938-92.165-27.78-96.11-92.61-156.25-104.22zM48.594 284.906c-10.873.225-18.26 5.755-23.344 16.594-5.81 12.387-7.114 32.47.438 57.063 5.75 18.73 16.52 37.718 28.75 51.625 12.23 13.906 25.9 22.076 35.374 22.406h.032c3.717.13 6.553-.682 8.812-2.75l-.187-.188 2.093-2.094c.793-1.168 1.52-2.548 2.187-4.187 2.81-6.9 3.28-18.552-1.844-33-6.885-19.417-19.12-31.932-33.375-34.78l-22.968-4.564 19.813-12.5 38.47-24.186c-16.65-16.822-34.55-27.607-49.376-29.22-1.7-.184-3.323-.25-4.876-.218zm236.25 5.406-24.53 25.375c100.442 17.878 55.45 141.005 159.31 176.188l-24.78-57.28c32.766 16.15 67.39 22.623 97.72 12.03-135.77-41.948-96.32-126.983-207.72-156.313zm-169.47 38.22-25.968 16.343c13.18 8.5 23.21 22.565 29.125 39.25 2.57 7.244 4.133 14.205 4.75 20.78l23.44-23.374c-8.08-19.19-19.035-37.566-31.345-53zm38.376 72.374-42.063 42-.156-.156c-4.255 3.942-9.456 6.765-15.186 7.938 23.268 14.873 44.644 19.346 56.812 9.562 4.26-3.426 7.043-8.36 8.47-14.406-.41-12.684-2.602-26.615-6.657-40.906-.382-1.346-.806-2.686-1.22-4.032z',   // tied-scroll
    'quest_\u7CBE\u826F': 'M103.432 17.844a86.782 86.782 0 0 0-3.348.08c-2.547.11-5.083.334-7.604.678-20.167 2.747-39.158 13.667-52.324 33.67-24.613 37.4 2.194 98.025 56.625 98.025.536 0 1.058-.012 1.583-.022v.704h60.565c-10.758 31.994-30.298 66.596-52.448 101.43a283.192 283.192 0 0 0-6.29 10.406l34.878 35.733-56.263 9.423c-32.728 85.966-27.42 182.074 48.277 182.074v-.002l9.31.066c23.83-.57 46.732-4.298 61.325-12.887 4.174-2.458 7.63-5.237 10.467-8.42h-32.446c-20.33 5.95-40.8-6.94-47.396-25.922-8.956-25.77 7.52-52.36 31.867-60.452a55.552 55.552 0 0 1 17.565-2.834v-.406h178.33c-.57-44.403 16.35-90.125 49.184-126 23.955-26.176 42.03-60.624 51.3-94.846l-41.225-24.932 38.272-6.906-43.37-25.807h-.005l.002-.002.002.002 52.127-8.85c-5.232-39.134-28.84-68.113-77.37-68.113C341.14 32.26 222.11 35.29 149.34 28.496c-14.888-6.763-30.547-10.723-45.908-10.652zm.464 18.703c13.137.043 27.407 3.804 41.247 10.63l.033-.07c4.667 4.735 8.542 9.737 11.68 14.985H82.92l10.574 14.78c10.608 14.83 19.803 31.99 21.09 42.024.643 5.017-.11 7.167-1.814 8.836-1.705 1.67-6.228 3.875-15.99 3.875-40.587 0-56.878-44.952-41.012-69.06C66.238 46.64 79.582 39.22 95.002 37.12a64.146 64.146 0 0 1 8.894-.573zM118.5 80.78h46.28c4.275 15.734 3.656 33.07-.544 51.51H131.52c1.9-5.027 2.268-10.574 1.6-15.77-1.527-11.913-7.405-24.065-14.62-35.74zm101.553 317.095c6.44 6.84 11.192 15.31 13.37 24.914 3.797 16.736 3.092 31.208-1.767 43.204-4.526 11.175-12.576 19.79-22.29 26h237.19c14.448 0 24.887-5.678 32.2-14.318 7.312-8.64 11.2-20.514 10.705-32.352a47.733 47.733 0 0 0-2.407-13.18l-69.91-8.205 42.017-20.528c-8.32-3.442-18.64-5.537-31.375-5.537H220.053zm-42.668.506a36.999 36.999 0 0 0-3.457.153 34.825 34.825 0 0 0-7.824 1.63c-15.11 5.02-25.338 21.54-20.11 36.583 3.673 10.57 15.347 17.71 25.654 13.938l1.555-.57h43.354c.946-6.36.754-13.882-1.358-23.192-3.71-16.358-20.543-28.483-37.815-28.54z',   // scroll-unfurled
    'quest_\u7A00\u6709': 'M311.9 47.95c-17.6 0-34.6.7-50.7 2.43L244.6 93.5l-4.9-40.04c-2.5.46-5 .94-7.5 1.47-9.1 1.94-15.1 7.22-20.3 14.87-5.2 7.65-8.9 17.5-12.1 26.6C191 121.5 184 148 178.4 175c6 5.1 12 10.3 17.9 15.4l30.7-17.6 33.8 26.1 51.9-19.7 61 24.5-6.8 16.7-54.4-21.8-54.7 20.7-32.2-24.9-14.9 8.5c19.6 17.3 38.6 34.4 56.5 51.2l14-6.4 33.9 16.1 31.2-13.1 24.2 23.3-12.4 13-15.8-15.1-27.6 11.7-33-15.8c6.9 6.7 13.6 13.2 20.1 19.7l1.7 1.8 19.5 76.3-7.8-5.7-53 .4-38.1-17.8-42.4 14.6-5.8-17 49.2-17 41.1 19.2 24.7-.2-70.7-51.7c-19.7 4.6-39.4 2.8-58.1-3.7-4.2 44.4-5.9 85.7-7 118.7-.4 10.7 2.7 23 7.5 32.5 4.9 9.5 11.7 15.4 15 16.1 5.2 1.2 19 3.2 37.7 5.1l12.4-39 19.1 41.7c16.7 1.2 35 2 53.5 2.2 28.2.3 57.1-.9 82-4.7 15.8-2.3 29.6-6 40.7-10.4-11.8-5.1-21.6-10.6-29.1-16.6-11.1-8.9-18.2-19.3-17.3-30.9v.2c5.4-96.4 10.8-188.8 30.3-286l.1-.4.1-.4c5.3-17.9 17.9-39.86 36.1-55.83-13.9-2.06-28.6-4-43.7-5.66l-22.3 25.3-2.2-27.7c-19-1.64-38.4-2.71-57.4-2.92h-5.7zm148.5 20.44c-4.7 3.69-9.2 8.03-13.3 12.73 12.1 8.18 21.4 23.38 21.8 36.98.3 7.8-1.9 14.9-7.7 21.4-5.8 6.4-15.6 12.4-31.6 15.8l3.8 17.6c18.6-4 32.3-11.5 41.2-21.4 9-9.9 12.7-22.2 12.3-34-.6-19.3-11.1-37.59-26.5-49.11zM25.44 71.91c-.24 1.61-.38 3.43-.38 5.62.1 7.69 2.03 18.17 5.83 30.17 3.41 10.7 8.27 22.5 14.35 34.8 10.63-5.3 20.59-11 28.41-18.1-4.42 12.5-10.15 24.7-18.6 36.5 4.14 7.2 8.63 14.4 13.45 21.5 10.64-5.3 20.72-13 29.52-26.1-3.3 16-8.47 30.6-18.27 41.8 6.53 8.5 13.5 16.8 20.75 24.5 8.7-9.3 15.6-21 20.7-34.9 3.8 18.5 2.6 35.3-5.7 49.4 8 7.2 16.3 13.7 24.8 19.1 6.1-14 8.9-30.6 8.5-49.7 9.2 23.7 11.3 42.9 9.6 59.5 20.2 9.2 40.8 12 61.3 6.1l4.2-1.3 69.3 50.6-5.9-22.8c-73-72.8-175.4-156.7-261.86-226.69zM312.8 123.9l33.2 13.8 31.3-9.9 5.4 17.2-37.5 11.9-33.6-14-28.8 8.1-4.8-17.4zm107.3 236.2c-.7 0-1.3.1-2 .1-3.5.1-7.2.5-11.1 1.3l3.4 17.6c12.2-2.3 20-.4 24.5 2.5 4.4 2.9 6.3 6.8 6.4 12.5.1 9.3-7 23-23.3 32.5 5.4 2.9 11.9 5.9 19.3 8.7 14.4-11.6 22.1-26.8 22-41.4-.1-10.7-5.2-21.2-14.6-27.4-6.7-4.3-15-6.5-24.6-6.4z',   // scroll-quill
    'quest_\u5353\u8D8A': 'M319.61 20.654c13.145 33.114 13.144 33.115-5.46 63.5 33.114-13.145 33.116-13.146 63.5 5.457-13.145-33.114-13.146-33.113 5.457-63.498-33.114 13.146-33.113 13.145-63.498-5.459zM113.024 38.021c-11.808 21.04-11.808 21.04-35.724 24.217 21.04 11.809 21.04 11.808 24.217 35.725 11.808-21.04 11.808-21.04 35.724-24.217-21.04-11.808-21.04-11.808-24.217-35.725zm76.55 56.184c-.952 50.588-.95 50.588-41.991 80.18 50.587.95 50.588.95 80.18 41.99.95-50.588.95-50.588 41.99-80.18-50.588-.95-50.588-.95-80.18-41.99zm191.177 55.885c-.046 24.127-.048 24.125-19.377 38.564 24.127.047 24.127.046 38.566 19.375.047-24.126.046-24.125 19.375-38.564-24.126-.047-24.125-.046-38.564-19.375zm-184.086 83.88a96.38 96.38 0 0 0-3.492.134c-18.591 1.064-41.868 8.416-77.445 22.556L76.012 433.582c78.487-20.734 132.97-21.909 170.99-4.615V247.71c-18.076-8.813-31.79-13.399-46.707-13.737a91.166 91.166 0 0 0-3.629-.002zm122.686 11.42a209.3 209.3 0 0 0-8.514.098c-12.81.417-27.638 2.215-45.84 4.522v177.135c43.565-7.825 106.85-4.2 171.244 7.566l-39.78-177.197c-35.904-8.37-56.589-11.91-77.11-12.123zm2.289 16.95c18.889.204 36.852 2.768 53.707 5.02l4.437 16.523c-23.78-3.75-65.966-4.906-92.467-.98l-.636-17.805c11.959-2.154 23.625-2.88 34.959-2.758zm-250.483 4.658L60.54 313.002h24.094l10.326-46.004H71.158zm345.881 0 39.742 177.031 2.239 9.973 22.591-.152-40.855-186.852h-23.717zm-78.857 57.82c16.993.026 33.67.791 49.146 2.223l3.524 17.174c-32.645-3.08-72.58-2.889-102.995 0l-.709-17.174c16.733-1.533 34.04-2.248 51.034-2.223zm-281.793 6.18-6.924 30.004h24.394l6.735-30.004H56.389zm274.418 27.244c4.656.021 9.487.085 14.716.203l2.555 17.498c-19.97-.471-47.115.56-59.728 1.05l-.7-17.985c16.803-.493 29.189-.828 43.157-.766zm41.476.447c8.268.042 16.697.334 24.121.069l2.58 17.74c-8.653-.312-24.87-.83-32.064-.502l-2.807-17.234a257.25 257.25 0 0 1 8.17-.073zm-326.97 20.309-17.985 77.928 25.035-.17 17.455-77.758H45.313zm303.164 11.848c19.608-.01 38.66.774 56.449 2.572l2.996 20.787c-34.305-4.244-85.755-7.697-119.1-3.244l-.14-17.922c20.02-1.379 40.186-2.183 59.795-2.193zm-166.606 44.05c-30.112.09-67.916 6.25-115.408 19.76l-7.22 2.053 187.759-1.27v-6.347c-16.236-9.206-37.42-14.278-65.13-14.196zm134.41 6.174c-19.63.067-37.112 1.439-51.283 4.182v10.064l177.594-1.203c-44.322-8.634-89.137-13.17-126.31-13.043zM26 475v18h460v-18H26z',   // spell-book
    'quest_\u4F20\u8BF4': 'M263.813 18.594c-50.387 12.75-80.69 66.325-50.813 111.22 22.477 33.773 44.967 61.167 8.75 79.06-23.353 11.54-50.027-16.454-46.125-49.28 4.812-40.485-18.705-79.927-46.125-88.188 46.237 106.42-43.46 176.998-24.53 77.094-30.286 16.095-32.784 59.017-11.25 122.72-40.372-17.2-55.07-66.767-38.282-120.564-35.866 28.35-53.3 130.904-14.626 183.47C136.425 464.08 248.156 496.343 268 496.343c21.144 0 117.334-33.716 189.594-115.125 41.782-47.074 50.926-168.9 9.22-243.658 5.98 25.335-6.117 76.786-33.845 94.032 4.998-57.774-3.913-140.944-36.69-171.53 32.622 172.802-93.01 152.202-48.374 99.53 29.51-34.825-.17-102.5-17.5-112.375 10.894 42.12-14.24 69.676-54.72 61.436-27.252-5.547-44.743-44.957-11.873-90.062zm-115.157 211.47h18.688V395.25l102.72 55.813L372.78 395.25V230.094h18.69v176.28l-4.908 2.657L274.5 469.876l-4.438 2.438-4.468-2.438L153.53 409.03l-4.874-2.655V230.062zm37.53.217 73.533 44.532v148.313l-73.533-41.438V230.28zm167.72 0v151.407l-75.5 42.563V276.03l75.5-45.75z',   // burning-book
    'quest_\u53F2\u8BD7': 'M93.998 27.8c-24.004-.13-42.94 15.268-54.732 32.778C27.094 78.653 20.66 98.816 24.684 115.1l.01.04 81.476 318.186c.11-9.534 2.292-19.376 6.22-28.596 4.24-9.948 10.73-19.412 19.245-27.21 7.477-7.44 17.398-13.343 29.234-16.575.002 0 .004 0 .007-.002a77.537 77.537 0 0 1 13.787-2.74l.658-.07 323.2 11.25-126.975-328.56-275.21-12.96a55.866 55.866 0 0 0-2.34-.062zm-.107 18.69c.52.003 1.043.017 1.567.04l263.046 12.39 112.408 290.867-299.46-9.77-.653.07c-26.13 2.814-47.677 15.802-60.554 33.823l-67.42-263.29v-.003c-1.57-6.362 2.12-25.013 11.942-39.6 9.516-14.132 23.03-24.603 39.123-24.525zm17.426 17.403L93.35 69.037l73.06 255.193 17.967-5.142-73.06-255.195zm52.48 19.2c3.22 62.57 46.11 84.672 81.54 87.507l9.07-16.85-43.873-19.943 15.91-8.95c-24.727-2.388-42.9-24.437-62.648-41.765zm180.157 2.948c-10.863 18.29-18.594 40.613-39.375 46.132l10.31 13.844-24.808 16.07 14.943 13.84c29.995-7.382 59.367-33.122 38.93-89.885zm44.406 88.26-33.432 59.067-18.184-40.082-25.455 50.627-50.07-37.266-8.277 35.157-76.937-59.768 46.058 99.145 13.426-21.8 45.862 59.07 19.857-46.41 41.196 47.108 17.785-52.03 20.13 28.827 8.04-121.644zM176.214 376.866c-23.563 2.688-39.208 17.766-46.63 35.19-6.863 16.106-5.658 33.007 1.804 42.7l315.006 10.862c-2.514-13.553-1.82-27.43 2.32-41.203l-21.546-6.818 34.252-20.055a126.91 126.91 0 0 1 7.658-10.48l-292.865-10.195z',   // evil-book
    'quest_\u795E\u8BDD': 'M105.063 18.03c71.2 31.42 129.344 86.117 152.5 155.75 23.155-69.633 78.953-124.33 150.03-155.75h-36.156c-53.802 15.416-89.834 45.46-107.25 92 2.238-52.074 18.275-78.34 40.25-92H203.094c21.98 13.66 38.044 39.926 40.28 92-17.415-46.54-53.446-76.584-107.25-92h-31.06zm386.968 4.157c-16.65 228.426-81.874 410.467-209.06 398.907 41.547 39.438 83.78 62.385 122.342 72.22l86.72-.002v-32.968c-27.303 13.718-52.895 14.545-130.938-13.438 68.627.614 101.042-14.37 130.937-51.656v-46.063c-20.77 32.913-58.994 60.416-130.936 75.438 64.71-34.947 107.585-89.884 130.937-180.844V22.188zM18.69 71.344V255.47c23.96 84.017 65.86 135.732 127.75 169.155-68.45-14.292-106.347-39.89-127.75-70.688v45.125c29.053 34.484 61.523 48.437 127.75 47.844-75.03 26.903-101.557 27.177-127.75 14.97v31.437h82.28c38.562-9.834 80.796-32.78 122.344-72.22-117.915 10.718-182.556-144.97-204.625-349.75zm113.687 82.406v176.28l4.875 2.658 112.063 60.875 4.468 2.406 4.44-2.408 112.06-60.875 4.908-2.656V153.75H356.5v165.188l-102.75 55.78-102.688-55.78V153.75h-18.687zm37.53.188v151.406l73.532 41.437V198.5l-73.53-44.563zm167.72 0-75.5 45.78v148.188l75.5-42.562V153.938z',   // book-aura
    // === 唯一物品 (unique) ===
    'unique_\u666E\u901A': 'M146.47 21.594c-19.843.39-40.255 13.992-46.94 38.937-36.28-36.277-90.65-8.066-79 41.595 11.826 50.403 99.55 64.537 114.25 90 0-32.133 66.5-82.522 54.19-135.125-5.728-24.468-23.862-35.773-42.5-35.406zM237 154.47c-35.243.73-68.834 22.932-79.688 69.31-24.11 103.027 106.126 201.72 106.126 264.66 28.8-49.877 200.592-77.563 223.75-176.282 22.82-97.274-83.624-152.5-154.687-81.437-13.49-50.343-55.558-77.08-95.5-76.25z',   // charm
    'unique_\u7CBE\u826F': 'M29.018 18.875c-2.63 10.297.047 21.72 8.044 29.72 10.035 10.034 25.46 11.696 37.29 5a604.628 604.628 0 0 0 17.357 15.12 30.586 30.586 0 0 0-.522 5.597c0 17.024 14.008 31 31.03 31 4.917 0 9.576-1.17 13.72-3.24a688.528 688.528 0 0 0 17.482 11.48 30.668 30.668 0 0 0-.732 6.635c0 17.024 14.008 31 31.03 31 7.577 0 14.55-2.772 19.964-7.345l13.873 8.125a27.974 27.974 0 0 0-.414 4.732v38.904L114.07 255.27v160.064l138.284 80.053 138.283-80.053V255.27L286.59 195.037V156.7c0-.983-.067-1.946-.172-2.897 5.393-3.07 10.655-6.08 15.697-8.994 5.226 3.992 11.736 6.377 18.762 6.377 17.023 0 31-13.976 31-31 0-1.867-.176-3.695-.498-5.476a621.335 621.335 0 0 0 17.978-12.298c3.97 1.855 8.38 2.9 13.02 2.9 17.023 0 31.03-13.976 31.03-31a30.73 30.73 0 0 0-.553-5.78 911.72 911.72 0 0 0 16.318-14.116c11.6 5.714 26.135 3.778 35.736-5.822 7.998-7.998 10.675-19.42 8.045-29.72H452.54c4.018 4.888 3.736 11.916-.85 16.5-4.887 4.888-12.55 4.89-17.437 0-4.585-4.585-4.867-11.614-.85-16.5h-20.414c-1.915 7.5-1 15.592 2.72 22.528a889.524 889.524 0 0 1-12.034 10.434c-5.575-5.288-13.083-8.555-21.297-8.555-17.024 0-31.03 14.01-31.03 31.032 0 5.45 1.438 10.583 3.948 15.05a600.57 600.57 0 0 1-12.797 8.673c-5.6-5.48-13.24-8.88-21.62-8.88-17.025 0-31.032 14.01-31.032 31.032 0 3.166.484 6.225 1.383 9.11-4.23 2.445-8.744 5.028-13.247 7.605a28.176 28.176 0 0 0-3.246-2.716c-6.692-4.768-14.72-6.882-22.714-7.014-7.996-.132-16.15 1.718-22.97 6.504a26.372 26.372 0 0 0-2.337 1.85c-4.367-2.573-8.764-5.164-12.947-7.622.642-2.47.984-5.056.984-7.716 0-17.024-14.007-31.032-31.03-31.032-7.977 0-15.29 3.075-20.812 8.094a691.735 691.735 0 0 1-13.248-8.596 30.657 30.657 0 0 0 3.56-14.34c0-17.025-13.977-31.033-31-31.033-8.26 0-15.804 3.304-21.388 8.642a585.729 585.729 0 0 1-13.79-12.067c3.063-6.575 3.715-14.03 1.94-20.98H68.568c4.018 4.887 3.736 11.915-.85 16.5-4.887 4.887-12.55 4.888-17.437 0-4.584-4.586-4.865-11.615-.848-16.5H29.018zm93.2 43.094c6.924 0 12.313 5.42 12.313 12.343s-5.387 12.312-12.31 12.312c-6.926 0-12.345-5.39-12.345-12.313 0-6.923 5.42-12.343 12.344-12.343zm260.157 0c6.924 0 12.344 5.42 12.344 12.343s-5.42 12.312-12.345 12.312c-6.924 0-12.344-5.39-12.344-12.313 0-6.923 5.42-12.343 12.345-12.343zM183.72 107.843c6.922 0 12.343 5.42 12.343 12.344 0 6.923-5.42 12.312-12.344 12.312-6.926 0-12.345-5.39-12.345-12.313 0-6.923 5.42-12.343 12.344-12.343zm137.155 0c6.924 0 12.313 5.42 12.313 12.344 0 6.923-5.39 12.312-12.313 12.312-6.924 0-12.344-5.39-12.344-12.313 0-6.923 5.42-12.343 12.345-12.343zm-69.164 38.013c4.695.078 9.355 1.536 12.18 3.55 2.826 2.012 4.01 3.805 4.01 7.292v27.52l-15.546-9-16.526 9.565V156.7c0-4.09 1.258-5.835 3.953-7.725 2.696-1.89 7.237-3.195 11.93-3.118zm-8.122 56.03v32.728l-74.182 43.21-28.558-16.462 102.74-59.476zm18.687.67 102.16 59.138-28.624 16.502-73.533-42.83-.002-32.81zm-9.988 48.62 72.256 42.085-.002 84.316-72.253 42.086-72.256-42.086.003-84.314 72.254-42.088zm.465 18.33-56.883 98.15v.724l56.566 32.977L309 368.38v-66.085l-56.248-32.79zm-119.994 8.764 28.586 16.48v84.027l-28.586 16.48V278.272zm239.19.668-.003 115.648-28.715-16.553v-82.54l28.717-16.555zM333.493 393.99l28.414 16.38-99.63 57.677v-32.574l71.216-41.483zm-161.77.375 71.864 41.86v32.494l-100.21-58.013 28.345-16.342z',   // gem-pendant
    'special-slot': 'M44.094 71.03C39.67 125.24 76.33 159.79 184.97 214.188c-56.36-10.118-110.31-31.38-161.846-63.718v.03c7.09 53.776 49.718 75.458 166.063 93.28-56.77 8.355-113.546 5.1-170.313-9.718 17.55 48.114 61.012 56.474 169.22 38.813-50.19 23.392-102.518 36.867-157 40.47 27.647 41.79 72.765 34.776 178.53-20.158a59.27 59.27 0 0 0 7.938 8.47L163 365.436l11.188 40.844 38.625-11.155 17.718-84.813a58.512 58.512 0 0 0 17.97 5.407l-17.625 84.217 26.656 31.094 28.408-32.155-19.063-83.594a58.446 58.446 0 0 0 17.75-6.342l19.97 87.593 36.78 11.5 10.156-43.186-55.436-64.156a59.403 59.403 0 0 0 7.094-7.782c106.15 55.19 151.367 62.3 179.062 20.438-54.483-3.602-106.81-17.077-157-40.47 108.207 17.662 151.67 9.302 169.22-38.812-56.758 14.816-113.524 18.067-170.283 9.72 116.344-17.824 158.94-39.506 166.032-93.282v-.03c-51.547 32.342-105.476 53.6-161.845 63.718 108.64-54.397 145.297-88.95 140.875-143.157-52.904 58.692-112.837 102.316-179.844 130.845 4.598-6.468 7.28-14.398 7.28-22.938.002-21.868-17.724-39.593-39.592-39.593-21.87 0-39.594 17.725-39.594 39.594 0 8.757 2.842 16.88 7.656 23.437-67.49-28.517-127.842-72.302-181.062-131.344zM236.22 222.5l20.905 45.563 20.563-44.782c11.325 7.093 18.812 19.662 18.812 34.095 0 22.32-17.9 40.188-40.22 40.188-22.318 0-40.217-17.87-40.217-40.188 0-14.993 8.088-27.957 20.156-34.875z', // special slot
    'unique_\u7A00\u6709': 'M256 25c-49.473 0-94.804 29.19-128.342 78.1C94.121 152.009 73 220.348 73 296c0 52.552 10.198 101.567 27.664 143h310.672C428.802 397.567 439 348.552 439 296c0-75.652-21.12-143.991-54.658-192.9C350.804 54.19 305.472 25 256 25zm-25.922 24.459c7.27.133 13.469 2.777 14.393 9.576-60.873 23.968-114.003 115.36-147.473 175.85 3.256-45.078 49.313-168.96 126.07-184.865a39.545 39.545 0 0 1 5.543-.555 32.66 32.66 0 0 1 1.467-.006zm37.375 76.18c1.031-.02 2.06.004 3.08.07 8.167.529 16.14 3.671 22.34 9.398a31.491 31.491 0 0 1 10.045 24.24c-1.18 32.573-10.66 64.15-18.488 94.893 3.385.972 6.424 2.376 9.13 4.24a27.11 27.11 0 0 1 4.405 3.8c2.754-1.075 5.565-1.672 8.283-1.776.477-.018.95-.021 1.42-.01 2.725.066 5.32.639 7.633 1.7l86.619-34.22 6.613 16.74-81.99 32.393c.05.259.103.516.144.774 1.18 7.31-1.118 14.602-6.433 20.242a20.78 20.78 0 0 1-2.805 2.457l44.885 19.375-7.488 39.367-17.684-3.363 4.793-25.195-33.504-14.463 20.836 32.98-23.25 30.908-14.385-10.82 15.782-20.978-20.577-32.569a23.632 23.632 0 0 1-3.545 1.303l4.9 48.629-42.556 7.086-2.957-17.756 25.914-4.314-3.691-36.618c-2.115-1.295-4.02-2.87-5.723-4.648-10.694 10.598-24 19.62-40.568 26.254l4.295 46.875-52.405 13.064-4.353-17.465 37.424-9.33-3.041-33.193-23.567 31.5-48.459-14.777 5.25-17.22 36.37 11.093 25.847-34.553c10.15-20.76 26.398-34.63 44.98-45.963-38.012-14.96-67.612-38.463-84.613-72.29-4.55-9.053-3.115-20.006 4.393-28.599 4.692-5.37 12.06-8.702 21.03-8.89 5.38-.113 11.338.904 17.642 3.29 17.494 6.624 29.89 18.587 39.431 32.409-2.086-10.15-3.328-20.782-3.134-32.115.192-11.237 4.46-20.59 11.232-26.41 5.926-5.094 13.283-7.402 20.5-7.545zm.365 17.996c-3.572.066-6.788 1.186-9.13 3.199-2.677 2.301-4.848 5.878-4.971 13.066-.449 26.273 8.551 49.377 17.367 73.862 6.61-25.57 12.966-50.761 13.846-75.065.169-4.675-1.44-7.753-4.27-10.367-2.829-2.613-7.104-4.387-11.29-4.658a18.624 18.624 0 0 0-1.552-.037zm-85.56 29.926a13.743 13.743 0 0 0-2.383.12c-2.841.412-4.416 1.742-5.568 3.061-2.306 2.639-2.157 8.094-1.866 8.674 14.766 29.38 40.367 49.957 75.276 63.592-5.725-12.831-11.042-25.53-17.229-36.654-9.35-16.81-20.187-29.689-37.437-36.22-4.67-1.767-8.147-2.494-10.793-2.573zm66.082 109.025c-13.198 8.263-24.09 17.416-31.871 29.578l.388 4.23.34.354c13.88-6.328 24.392-14.474 32.89-23.988a54.511 54.511 0 0 1-1.747-10.174zM89 457v30h334v-30H89z',   // amber-mosquito
    'unique_\u5353\u8D8A': 'M54.125 102.188c-15.624 74.885 20.42 123.6 64.125 150.562-33.063-7.81-65.052-19.482-98.25-36.844 25.5 77.488 81.164 95.816 129.906 90.75-26.933 14.252-55.392 25.3-83.937 32.78 70.04 43.512 120.987 16.005 149-22.28-30.186-17.833-52.692-53.794-63.032-98.344-38-34.814-71.414-75.012-97.813-116.625zm402.938 0c-26.397 41.608-59.816 81.786-97.813 116.593-10.338 44.564-32.84 80.54-63.03 98.376 28.01 38.285 78.957 65.792 149 22.28-28.542-7.48-56.978-18.53-83.908-32.78 48.736 5.055 104.38-13.28 129.875-90.75-33.197 17.362-65.187 29.035-98.25 36.844 43.705-26.963 79.75-75.677 64.125-150.563zm-201.47 26.187c-23.56 0-44.93 3.576-61.218 9.844-8.145 3.133-15.045 6.906-20.438 11.81-5.392 4.907-9.5 11.53-9.5 19.157 0 .89.05 1.765.157 2.625 2.62 64.952 32.08 117.553 67.28 133.188l6.94 3.094-1.595 7.406c-8.645 40.282-20.575 63.61-40.94 77.03-11.193 7.378-14.184 13.215-14.374 15.126-.19 1.91.765 4.2 6.844 7.906 12.158 7.41 39.925 13.157 66.844 13.157 26.872 0 53.258-5.944 64.687-13.408 5.716-3.73 6.812-6.22 6.626-8.53-.186-2.312-2.937-7.934-13.094-15.22-19.326-13.862-31.327-36.107-39.843-76.062l-1.595-7.406 6.938-3.094c35.2-15.635 64.662-68.236 67.28-133.188h-.03c.106-.86.156-1.735.156-2.625 0-7.626-4.077-14.25-9.47-19.156-5.393-4.905-12.324-8.677-20.47-11.81-16.288-6.27-37.627-9.845-61.186-9.845zm0 18.688c21.617 0 41.154 3.47 54.47 8.593 6.657 2.562 11.708 5.563 14.593 8.188 2.886 2.625 3.375 4.28 3.375 5.344 0 1.063-.488 2.718-3.374 5.343-2.885 2.626-7.936 5.627-14.594 8.19-13.315 5.122-32.852 8.593-54.468 8.593-21.616 0-41.184-3.47-54.5-8.594-6.658-2.563-11.708-5.564-14.594-8.19-2.886-2.624-3.375-4.28-3.375-5.343 0-1.063.49-2.718 3.375-5.343 2.886-2.625 7.936-5.626 14.594-8.188 13.316-5.123 32.884-8.594 54.5-8.594z',   // holy-grail
    'unique_\u4F20\u8BF4': 'M200.947 18.686c-6.98.087-14.64.774-22.85 1.9 27.57 20.468 51.098 45.25 67.594 70.527 1.66 0 3.312.012 4.958.047 18.066.39 35.487 2.906 53.217 7.2-15.695-28.457-29.935-50.19-47.45-63.22-13.817-10.278-30.063-16.168-52.52-16.454-.967-.013-1.95-.013-2.948 0zm-91.66 22.96c-.73-.002-1.46.006-2.195.022-14.045.31-29.36 3.92-46.86 11.13 56.18 18.807 106.985 50.468 133.907 83.585 18.377-5.13 29.44-14.72 36.454-28.817C195.84 78.18 168.118 56.19 140.65 46.96c-10.168-3.418-20.433-5.306-31.363-5.315zm-.203 52.786c-39.42 6.758-74.73 31.854-87.822 74.19v322.345h212.73C100.352 442.58 61.19 206.49 187.115 230.104c5.838-14.164 9.92-28.027 11.018-41.465l18.627 1.522c-1.684 20.592-8.828 40.49-18.033 59.943-.732 2.035-1.472 4.12-2.186 6.063 32.842 85.24 113.77 160.69 169.495 168.197.915.033 1.905-.002 2.953-.09 17.016 1.035 35.86-4.222 52.21-22.304l7.984-8.83-10.473-5.658c-6.507-3.515-14.29-7.094-18.167-10.925-1.938-1.916-2.793-3.47-3.074-5.194-.282-1.725-.13-4.227 2.23-8.578l10.673-19.656-21.484 6.222c-6.304 1.825-17.305-3.032-23.224-10.71-2.96-3.84-4.408-7.907-4.387-10.843.02-2.938.72-5.125 4.747-8.05l19.453-14.125-23.884-2.72c-9.974-1.137-16.37-6.658-19.17-12.294-2.802-5.634-2.312-10.084 1.375-13.31l12.204-10.677-15.358-5.205c-6.717-2.276-10.296-7.555-10.357-10.633-.028-1.373.238-2.666 1.843-4.476 10.93-2.39 21.258-.45 28.088 6.374 6.154 6.146 8.35 15.128 6.977 24.832 8.55-2.254 16.985-1.616 24.112 2.494 9.34 5.387 14.647 15.692 15.67 27.965 15.212-10.132 32.152-12.725 45.262-5.164 15.467 8.92 21.36 29.513 16.805 51.75 23.992-33.355 34.588-75.717 5.617-120.43-46.726-4.442-81.693-30.676-93.293-67.64-5.026-16.016-21.284-28.67-42-37.904l-.08.217c-29.74-10.823-55.575-17.35-82.604-18.733l.08.155c-2.294-.093-4.56-.16-6.762-.172-9.537 22.874-28.662 39.9-57.436 46.054l-5.906 1.262-3.576-4.864c-14.216-19.33-41.23-40.452-74.002-58.074zm156.215 65.26c27.927-.073 44.874 11.617 42.09 44.45-35.844 3.39-51.933-16.683-63.074-42.632 7.507-1.155 14.538-1.8 20.983-1.817zm48.407 66.363c3.708.07 7.14.994 10.014 2.812a35.171 35.171 0 0 0-4.16 3.543c-5.246 5.24-8.087 12.122-7.956 18.742.183 9.322 5.27 17.184 12.68 22.56-3.14 8.103-2.452 17.455 1.407 25.22 3.813 7.668 10.54 14.273 19.302 18.398-1.445 3.366-2.375 6.862-2.4 10.33-.062 8.407 3.38 16.042 8.273 22.39 6.792 8.81 16.862 15.936 28.026 17.91-.183 2.18-.204 4.333.133 6.407 1.05 6.444 4.515 11.66 8.38 15.48 3.41 3.37 7.19 5.892 10.798 7.993-6.345 4.792-12.414 7.056-18.618 7.79-6.515-7.937-9.71-19.084-9.41-31.454-11.767 6.177-24.21 7.156-34.12 1.44-14.668-8.46-19.393-29.036-13.187-50.33-11.336 2.77-22.13.92-29.187-6.132-8.875-8.865-9.535-23.626-3.094-37.95-3.676-.615-6.963-2.166-9.525-4.725-8.808-8.798-5.773-26.09 6.776-38.626 7.843-7.835 17.546-11.957 25.87-11.8z',   // dragon-head
    'unique_\u53F2\u8BD7': 'M365.8 22.43c-10.6.2-22.6 2.5-36.5 7.6-51.7-7.9-149.3 1.1-219.4 67.5C91.73 113 75.93 132 63.51 154.1 5.036 258.4 43.62 394.3 150.4 457.6 257 520.8 390.1 487.3 448.5 383c48.1-85.5 30.6-192.7-36.4-263.2-7.9-3.5-16.1-6.1-24.4-5.9 1.7 1.4 3.1 2.7 4.7 4.1l-12.6 13.9c-2.3-2.2-5-4.6-7.2-6.3-1.3 4.3-1.6 10.1-.2 17.3 42.4 51.9 55 135.2 23.8 191.2-38.7 69.3-128.2 93.7-197.5 52.3-69.4-41.3-85.6-127.1-46.9-196.4 23.7-42.5 68.2-66.4 112.1-66.2 10.4 0 20.8 1.4 30.8 4.3-3.9-12.9-6-24.2-8.1-36.77l6.2-3.1c9.4-4.7 17.7-11.6 25.2-20.5l-5.6-.7 2.4-18.6c4.1.51 8.1 1.1 12.2 1.7l-1.1 6.9c5.2 3.14 10.6 6.44 16 9.7-9.4 14.3-20.7 26.4-34.4 34.67 2.7 14 7.5 30.6 15.4 46.5 14.2 26.1 32.9 50.5 59.1 53.9-14-17.6-22.8-34.6-26.8-50-4.5-17.3-3.1-33.2 6.1-44.3 6.8-8.27 17.5-12.37 29.7-12.07 4.1.1 8.3.6 12.7 1.6 16.5 3.97 35.5 14.47 56.8 32.47 8.2-10.5 9.8-23 7.6-37.07-31.5-9.2-45.4-70.8-102.3-70zm2.9 16.4c4.4.1 9.4 1.2 14.4 3.3 13 5.4 21.5 15.8 18.9 23.1-2.6 7.3-15.3 8.8-28.4 3.3-13.1-5.5-21.6-15.8-19-23.1 1.5-4.1 6.2-6.4 12.3-6.6zm-73.4 8-.7 18.7c-6-.36-12.1-.6-18.1-.3l-.5-18.6c6.4-.27 12.9-.1 19.3.2zm-38.6 1 1.8 18.6c-6.3.78-12.2 1.29-17.6 2.5l-3.5-18.4c6.9-.99 12.8-2.16 19.3-2.6zm-38 7.29 4.6 17.81c-6.1 1.64-11 3.3-16.9 5.4l-6.5-17.5c7.9-2.65 11.8-4.19 18.8-5.71zm-36.9 13.31 8.2 16.8c-5.5 2.62-11.4 5.72-16 8.4l-9.3-16.2c5.8-3.17 11.9-6.32 17.1-9zM159 103.3c-5.4 3.9-9.3 7-14 10.9L132.9 100c5-4.5 10.9-8.79 15.4-12.27 3.2 5.27 7.1 10.45 10.7 15.57zm-40.4 10 13.3 13.1c-4.2 4.5-8.6 9.2-11.9 13.3l-14.5-11.9c4.2-5.2 9.2-10.6 13.1-14.5zm287.7 18.4c4.4 4.9 9.1 10.3 12.6 14.9L404.1 158c-3.7-4.8-8-9.7-11.6-13.6zM93.76 143.4 109.1 154c-3.4 5.1-6.7 10.6-9.41 15.1l-16.25-9.2c3.29-5.7 6.87-11.8 10.32-16.5zm336.34 19.2c3.6 5.6 7.1 11.9 9.6 17.1l-16.6 8.4c-3-5.8-5.6-10.4-8.8-15.5zM74.6 177.3l16.99 7.8c-2.53 5.7-4.93 11.7-6.66 16.5l-17.6-6.2c1.65-6.4 3.64-12.6 7.27-18.1zm373 20.3.1.1v.1c2.2 6.1 4.4 12.3 5.9 18.6l-18 4.7c-1.8-5.9-3.6-11.9-5.5-16.9 5.9-2 11.7-4.3 17.5-6.6zM61.67 214l18.08 4.7c-1.45 6-2.71 12.3-3.6 17.5l-18.42-3.1c1.24-6.7 2.44-13.7 3.94-19.1zm396.03 21.5c.6 6.7 1.6 13.6 2 19.6l-18.6 1c-.3-5.8-1.1-11.6-1.8-17.4 5.6-1.2 12.4-2.2 18.4-3.2zM55.52 252.7l18.41 1c-.51 6 0 11.9 0 17.9l-18.67.7c-.15-6.8 0-13.8.26-19.6zm385.68 21.1 18.7 1c-.4 7.4-.9 12.7-1.8 19.5l-18.5-2.5c.9-6 1.3-12 1.6-18zm-362.73 33-18.19 4.3c-1.51-6.3-2.45-12.8-3.32-19.2l18.52-2.5c.47 5.7 1.81 12.4 2.99 17.4zm357.83 2.3 18.2 4.3c-1.4 6.4-3.2 12.5-5.2 18.7v.1l-.1.1c-5.9-2.1-11.8-4-17.7-5.9v-.2c1.9-5.6 3.6-11.3 4.8-17.1zM83.39 323.8c2.16 6.2 4.23 11.1 6.62 16.5l-16.94 7.8c-2.96-5.8-5.04-12-7.17-18.2 5.61-2 12.5-4.2 17.49-6.1zm341.71 19.3 17.2 7.3c-2.8 6.7-5.6 11.8-8.5 17.6l-16.4-8.9c2.9-5.2 5.5-11.2 7.7-16zM98.28 355.9c3.22 5.2 6.52 10.7 9.82 14.8l-14.98 11.2c-4.1-5.6-8.23-11.6-11.13-16.4 4.67-3.5 10.88-6.7 16.29-9.6zm310.02 18.5 15.5 10.4c-4.1 6.1-7.1 10.4-11.3 15.7L397.8 389c3.7-4.7 7.1-9.6 10.5-14.6zm-288.9 10c4 4.5 8.3 8.7 12.6 12.8l-12.7 13.7c-4.8-4.5-9.8-9.6-13.8-13.8zm266.7 18 13.6 12.9c-5.1 5.2-9.3 9.4-14.2 13.6l-12.2-14.1c4.5-4.2 9.2-8.5 12.8-12.4zm-240.5 6.2c4.7 3.6 9.6 7.1 14.7 10.4l-10.2 15.7c-5.5-3.5-10.6-7.3-15.8-11.2zm213.8 17.2 10.7 15.3c-5.4 3.8-11.3 7.6-16.3 10.5l-9.4-16.2c5.8-3.3 9.8-6 15-9.6zm-183.6 2.4c5.2 3 10.6 5.6 16.1 8.1l-7.9 17c-5.8-2.8-11.6-5.6-17.3-8.7zm152.8 15.1 7.5 17.1c-6 2.8-12.2 4.9-18.5 6.9l-5.5-17.9c5.6-1.6 11.1-3.7 16.5-6.1zm-120 .1c5.8 2.2 11.8 4.2 16.8 5.8l-5.2 18c-6.4-2.1-13-4.2-18.5-6.5 2.3-5.7 4.7-12 6.9-17.3zm34 10c6 1.1 12.1 1.8 17.4 2.2l-1 18.7c-6.8-.9-13.8-1.4-19.8-2.5zm52.4.2 3.3 18.4c-6.6 1.6-12.6 2.3-19.7 2.3l-.9-18.6c5.8-.3 11.5-1.2 17.3-2.1z',   // ouroboros
    'unique_\u795E\u8BDD': 'M255.9 21.04c-11.8 0-22.2 4.08-28.6 10.01-5.6 4.98-8.6 11.41-8.6 18.11 0 5.55 2.2 11.01 5.9 15.48-16.4 4.97-30.1 13.64-39 24.53 22.1-7.67 45.7-11.86 70.3-11.86 24.6 0 48.3 4.19 70.3 11.86-8.9-10.89-22.6-19.56-39-24.53 3.9-4.47 5.9-9.93 5.9-15.48 0-6.7-3-13.13-8.5-18.11-6.4-5.93-16.9-10.01-28.7-10.01zm0 20.34c5.3 0 10.1 1.27 13.6 3.52 1.7 1.16 3.4 2.43 3.4 4.27 0 1.76-1.7 3.03-3.4 4.19-3.5 2.33-8.3 3.61-13.6 3.61-5.3 0-10.1-1.28-13.6-3.61-1.6-1.16-3.3-2.43-3.3-4.19 0-1.84 1.7-3.11 3.3-4.27 3.5-2.25 8.3-3.52 13.6-3.52zm.1 48.1c-110.8 0-200.72 90.02-200.72 200.82S145.2 491 256 491s200.7-89.9 200.7-200.7c0-110.8-89.9-200.82-200.7-200.82zm0 32.62c92.9 0 168.2 75.3 168.2 168.2 0 92.8-75.3 168.2-168.2 168.2-92.9 0-168.26-75.4-168.26-168.2 0-92.9 75.36-168.2 168.26-168.2zm-8.2 6.3c-9.6.5-19 1.9-28.3 4.1l2.3 7.8c8.4-2 17.1-3.3 26-3.8v-8.1zm16.2 0v8.1c9 .5 17.7 1.8 26 3.8l2.2-7.8c-9.1-2.2-18.6-3.6-28.2-4.1zm-60 8.5c-9 3.2-17.6 7-25.8 11.6l4.1 7.1c7.7-4.3 15.6-7.9 23.9-10.8l-2.2-7.9zm103.7 0-2 7.9c8.4 2.9 16.2 6.5 23.8 10.8l4.2-7.1c-8.2-4.6-16.9-8.4-26-11.6zm-143.3 20.3c-7.5 5.4-14.6 11.4-21.1 17.9l5.8 5.8c5.9-6.1 12.5-11.7 19.5-16.6l-4.2-7.1zm182.9 0-4 7.1c6.9 4.9 13.5 10.5 19.5 16.6l5.7-5.8c-6.5-6.5-13.7-12.5-21.2-17.9zm-91.4 11.5c-37 0-67.4 28.6-70.3 64.9l15.9 4.7c.7-29.6 24.7-53.4 54.4-53.4 30.1 0 54.4 24.4 54.4 54.3 0 15-6.2 28.7-16 38.5l.1.1c1.7 2.7 3 5.6 4.1 8.6.9 3 1.7 5.7 2.3 8.6v.4c33.8-16.7 57.2-51.5 57.2-91.7 0-3.8-.2-7.3-.6-10.9-3.2-3.3-6.3-6.4-9.8-9.5 1.5 6.5 2.3 13.4 2.3 20.4 0 28.7-13 54.7-33.5 71.8 6.3-10.6 10.1-23 10.1-36.3 0-38.9-31.7-70.5-70.6-70.5zm-91.8 14.6c-3.3 3.1-6.5 6.2-9.7 9.5-.3 3.6-.5 7.1-.5 10.9 0 7.3.7 14.2 2.1 20.9l9.1 2.7c-2.1-7.5-3.1-15.4-3.1-23.6 0-7 .7-13.9 2.1-20.4zm-31.6 4c-5.8 7.1-10.9 14.6-15.4 22.6l7.1 4c4.1-7.4 8.8-14.3 14-20.8l-5.7-5.8zm246.8 0-5.7 5.8c5.3 6.5 10 13.4 13.9 20.8l7.1-4c-4.4-8-9.5-15.5-15.3-22.6zm-269.2 37.1c-2.5 5.7-4.6 11.4-6.4 17.6l.1-.3c3.4-5 7.9-9.3 12.9-12.5l.3-.6-6.9-4.2zm291.8 0-7.2 4.2c3.2 7.3 5.7 15.1 7.6 23.1l7.9-2.1c-2.1-8.8-4.9-17.3-8.3-25.2zm-261.2 11.5c-13.4.1-25.7 9-29.7 22.5l114.8 34.2c-4.9 16.7 4.6 34.2 21.2 39.2L361.7 366c16.6 5 34.1-4.4 39.1-21l-114.6-34.4c4.9-16.5-4.7-34.1-21.3-39.1 0 0-72.4-21.5-114.8-34.3-3.1-.9-6.3-1.4-9.4-1.3zm-42.09 29.7c-.9 6.9-1.4 14-1.4 21.3 0 1.3.1 2.9.1 4.2h8.09v-4.2c0-6.5.4-12.9 1.2-19.2l-7.99-2.1zm314.59 0-7.9 2.1c.7 6.3 1.3 12.7 1.3 19.2 0 1.3 0 2.9-.2 4.2h8.2v-4.2c0-7.3-.5-14.4-1.4-21.3zm-157.3 24.7c6.3 0 11.5 5 11.5 11.3 0 6.4-5.2 11.6-11.5 11.6s-11.5-5.2-11.5-11.6c0-6.3 5.2-11.3 11.5-11.3zM98.51 307.4c1 8.2 2.89 16.4 5.09 24.3l7.9-2.1c-2.1-7.2-3.8-14.6-4.8-22.2h-8.19zm306.69 0c-1.1 7.6-2.7 15-4.8 22.2l7.8 2.1c2.2-7.9 4.1-16.1 5.2-24.3h-8.2zm-191.3 10.9c-19 13.3-31.4 35.3-31.4 60.1 0 10.4 2.3 20.4 6.2 29.7 8.8 4.9 17.9 8.8 27.6 11.7-10.8-10.7-17.5-25.2-17.5-41.4 0-19 9.3-36 23.7-46.3-3.8-4.1-6.7-8.7-8.6-13.8zM116.8 345l-7.9 2c3.1 7.6 6.8 14.7 11 21.6l6.9-4.2c-3.8-6.2-7-12.8-10-19.4zm194.8 20.5c.9 4.1 1.4 8.5 1.4 12.9 0 16.2-6.7 30.7-17.4 41.4 9.6-2.9 18.8-6.8 27.5-11.7 4-9.3 6.2-19.3 6.2-29.7 0-2.7-.2-5.2-.4-7.7l-17.3-5.2zM136 377.9l-7.1 4.1c4.7 6.2 9.7 12.1 15.3 17.3l5.7-5.5c-5.1-5-9.7-10.3-13.9-15.9zm243.9 2.3-.2.1c-2.1.3-4 .6-6.2.7h-.1c-3.6 4.5-7.3 8.8-11.5 12.8l5.8 5.5c5.5-5.2 10.5-11.1 15.2-17.3l-3-1.8zm-217.8 24-5.9 5.9c6 4.8 12.2 9.7 18.8 13.6l3.8-7.8c-5.7-2.9-11.4-6.8-16.7-11.7zm187.7 0c-5.4 4.9-11.1 8.8-16.8 11.7l3.9 7.8c6.5-3.9 12.8-8.8 18.7-13.6l-5.8-5.9zm-156.4 19.5-4.1 6.8c6.6 4 13.7 5.8 20.7 8.8l2.2-7.9c-6.5-1.9-12.7-4.8-18.8-7.7zm125.2 0c-6.2 2.9-12.5 5.8-19.1 7.7l2.3 7.9c7.2-3 14-4.8 20.7-8.8l-3.9-6.8zm-90.7 11.7-2 7.8c7.1 1 14.5 1.9 21.9 1.9v-7.7c-6.8 0-13.5-1.1-19.9-2zm55.9 0c-6.3.9-13 2-19.8 2v7.7c7.5 0 14.8-.9 22.1-1.9l-2.3-7.8z',   // astrolabe
    // === 杂物 (box) ===
    'box_\u666E\u901A': 'm37.727 25 78 78h280.546l78-78H37.727zM25 37.727v436.546l78-78V115.727l-78-78zm462 0-78 78v280.546l78 78V37.727zM79.957 40a8 8 0 0 1 8 8 8 8 0 0 1-8 8 8 8 0 0 1-8-8 8 8 0 0 1 8-8zM432 40.793a8 8 0 0 1 8 8 8 8 0 0 1-8 8 8 8 0 0 1-8-8 8 8 0 0 1 8-8zM112 72a8 8 0 0 1 8 8 8 8 0 0 1-8 8 8 8 0 0 1-8-8 8 8 0 0 1 8-8zm287.45 0a8 8 0 0 1 8 8 8 8 0 0 1-8 8 8 8 0 0 1-8-8 8 8 0 0 1 8-8zm63.42 0a8 8 0 0 1 8 8 8 8 0 0 1-8 8 8 8 0 0 1-8-8 8 8 0 0 1 8-8zM48 73.047a8 8 0 0 1 8 8 8 8 0 0 1-8 8 8 8 0 0 1-8-8 8 8 0 0 1 8-8zM79.395 104a8 8 0 0 1 8 8 8 8 0 0 1-8 8 8 8 0 0 1-8-8 8 8 0 0 1 8-8zm352.605.2a8 8 0 0 1 8 8 8 8 0 0 1-8 8 8 8 0 0 1-8-8 8 8 0 0 1 8-8zM121 121v193.273l53.7-53.7L174.065 121H121zm71.064 0 .555 121.654 54.38-54.38V121h-54.936zM265 121v49.273L314.273 121H265zm74.727 0L121 339.727V391h51.273L391 172.273V121h-51.273zM391 197.727l-53.023 53.023V391H391V197.727zm-71.023 71.023L265 323.727V391h54.977V268.75zM247 341.727 197.727 391H247v-49.273zM77.97 392a8 8 0 0 1 8 8 8 8 0 0 1-8 8 8 8 0 0 1-8-8 8 8 0 0 1 8-8zm354.03.658a8 8 0 0 1 8 8 8 8 0 0 1-8 8 8 8 0 0 1-8-8 8 8 0 0 1 8-8zM115.727 409l-78 78h436.546l-78-78H115.727zM48 423.752a8 8 0 0 1 8 8 8 8 0 0 1-8 8 8 8 0 0 1-8-8 8 8 0 0 1 8-8zm64 .8a8 8 0 0 1 8 8 8 8 0 0 1-8 8 8 8 0 0 1-8-8 8 8 0 0 1 8-8zm288 .712a8 8 0 0 1 8 8 8 8 0 0 1-8 8 8 8 0 0 1-8-8 8 8 0 0 1 8-8zm64 4.74a8 8 0 0 1 8 8 8 8 0 0 1-8 8 8 8 0 0 1-8-8 8 8 0 0 1 8-8zM432 456a8 8 0 0 1 8 8 8 8 0 0 1-8 8 8 8 0 0 1-8-8 8 8 0 0 1 8-8zm-352 2.56a8 8 0 0 1 8 8 8 8 0 0 1-8 8 8 8 0 0 1-8-8 8 8 0 0 1 8-8z',   // wooden-crate
    'box_\u7CBE\u826F': 'M230.125 18.156V247h49.313V18.156h-49.313zM78.812 21.438l-16 136.906c48.707 30.112 97.637 47.843 148.625 53.094V33.125c-44.244-1.822-88.46-5.89-132.625-11.688zm349.438.28c-43.398 6.814-86.784 10.647-130.125 11.97v175c46.732-7.458 95.816-24.375 148.438-50.844L428.25 21.72zm-1.938 166.532c-44.474 19.847-87.06 32.836-128.187 38.97V247h37.031v143.188h-37.031v8.718c0 34.41-20.516 56.084-43.25 56.28-22.734.2-43.438-21.34-43.438-56.28v-8.72l-27.656.002h-9.343V247h37.001v-17.188c-43.774-4.164-86.14-16.857-127.687-38.062 5.04 92.69 3.66 185.37-5.063 278.063 117.402 32.047 234.788 31.002 352.188 0-6.853-93.858-9.223-187.706-4.563-281.563zm-233.187 77.438V371.5H316.47V265.687H193.124zm20.47 18.156H296v67.5h-82.406v-67.5zm18.686 18.687v30.126h45.032V302.53h-45.03zm-2.155 87.658v8.718c0 28.23 13.32 37.692 24.594 37.594 11.27-.098 24.718-10.018 24.718-37.594v-8.72l-49.313.002z',   // knapsack
    'box_\u7A00\u6709': 'M146.857 20.842c-12.535-.036-24.268 2.86-37.285 9.424h.004C61.356 54.6 19.966 120.734 17.982 175.91l41.848 14.236c4.33-61.89 47.057-128.37 101.527-155.86h.002a133.652 133.652 0 0 1 13.185-5.8l-22.26-7.45a83.687 83.687 0 0 0-5.428-.194zm59.34 20.19c-10.478-.09-22.832 3.093-36.424 9.943l.004-.004c-48.23 24.34-89.625 90.513-91.548 145.436l156.485 53.24c3.865-62.22 46.797-129.372 101.613-157.035h.002l.002-.003a134.399 134.399 0 0 1 12.832-5.666l-134.54-45.036a43.905 43.905 0 0 0-8.427-.873zm174.97 58.323c-10.476-.09-22.83 3.092-36.42 9.94l-.005.002c-48.577 24.518-90.225 91.473-91.586 146.623l46.205 15.72c3.914-62.188 46.825-129.274 101.607-156.92a128.588 128.588 0 0 1 13.53-5.91l-26.544-8.884a44.788 44.788 0 0 0-6.785-.57zm63.554 22.014c-10.267.093-22.094 3.353-35.333 10.034-47.158 23.8-87.777 87.587-91.362 141.75l174.55-73.726c-.404-39.01-10.754-61.304-24.415-71.082a36.057 36.057 0 0 0-7.55-4.137l-.01.034-4.735-1.584c-3.48-.887-7.195-1.327-11.144-1.29zM17.9 195.622l-.035 187.484L59.46 397.58V209.764l-41.56-14.14zm60.25 20.498v187.962l156.282 54.37V269.288l-29.053-9.886v119.43L104.325 344.75V225.025L78.15 216.12zm414.22 3.683L318.433 293.27v189.236l173.935-73.504v-189.2zm-369.354 11.582v99.947l63.675 21.477v-99.763l-63.674-21.662zm31.306 28.797c9.705 0 17.573 7.867 17.573 17.572 0 6.34-3.37 11.88-8.407 14.97v28.53h-18.69v-28.746c-4.838-3.13-8.048-8.562-8.048-14.754 0-9.705 7.867-17.572 17.572-17.572zm98.797 15.464v189.307l46.626 16.22V291.51l-46.627-15.864z',   // locked-chest
    'box_\u5353\u8D8A': 'M410.365 101.005c8.21-22.26 16.21-31.12 20.33-34.45 3.06-2.48 5.73-3.42 7.92-2.81 4 1.13 8.49 7.45 11.88 16.89 10.89 30.34 10 84.28-.93 129.51zm-286 72.92c7.52-31 10.28-66.13 7.77-94.92l-43.6-4.86zm289.46-113-301.2-33.53c-2.5-.28-5.24 1.46-7.11 3-3.67 3-10.42 10.32-17.66 27.64l308.68 34.34c5.16-13.25 11.02-23.89 17.31-31.43zm-228.78 298.71v-70.72l10.76 1.19 42.24 5.18v70.51zm16-40.34a13 13 0 0 0 5.34 10.29l-2.34 24.42 17 1.74-4-25a9.54 9.54 0 0 0 5-9.15 13.64 13.64 0 0 0-11.06-12.59s.17.1.13.1c-5.95-.68-11.07 3.9-10.07 10.1zm53 64.45-85-9.84v-86.72l-1.05-.09a8.14 8.14 0 0 1-7.27 6.71 8 8 0 0 1 5.23 8.9 8 8 0 0 1-8 6.66c8.453 4.004 4.341 16.778-4.86 15.1a8 8 0 0 1-8 13.8 8.01 8.01 0 0 1-12.28 10.29v.09a8 8 0 0 1-3.86 8.37l9.13 5.35v14.25l-12 7.13-12-7.12v-14.26l8.15-4.82a8.21 8.21 0 0 1-5.07-5.92.418.418 0 0 1 0-.1 8 8 0 0 1-15.18-5c-6.851 7.214-18.094-2.065-12.31-10.16-8.346 4.519-16.217-6.676-9.14-13-9.17 2.661-14.453-10.083-6.09-14.69a8 8 0 0 1-3.21-15.67c-9.294-1.047-9.548-14.463-.3-15.86-.669-.164-1.264-.473-1.83-.76l-17.24-1.86.6 167.11 309.18 34.49-.6-165.83-107-13.05zm140.06-164 4.72 1.91.91.58 38.72 4.31-23.26-64.77-12.82 37c-.16.46-3.41 9.8-8.27 20.99zm-208.54-39.74 5 5.49 12.75-11.15 21.45-2.28 16.61 15.35 10.51 8.73 18.54-9.29 3.44.5c.12-.67.25-1.34.38-2 3.08-16.1 7.35-30.16 7.53-30.75l13.39-43.91 16.88 42.71 8.42 21.42 10.66-12.39 22.14-25.73 5.78 33.45 3.29 19.1 17.1-9.64 35.09-19.79-18.48-51.4-247.86-27.61c2.51 34.94-1.85 77.32-12.39 112h2.32l7-12.86h40.46zm-111.29 97.39c7.6 2.1 7.9 12.766.43 15.29 7.737.867 9.802 11.153 3 14.94 7.653-.548 11.614 8.947 5.84 14 7.313-2.115 13.168 6.216 8.7 12.38 6.288-3.518 13.657 2.417 11.56 9.31 4.53-4.723 12.506-2.304 13.65 4.14 2.057-5.713 9.48-7.141 13.51-2.6-1.285-6.404 5.23-11.566 11.17-8.85-4.564-5.77.425-14.123 7.67-12.84-6.419-4.541-3.122-14.648 4.74-14.53-7.316-3.503-5.375-14.415 2.7-15.18a8 8 0 0 1-5.38-8l-76.43-8.26c-.41.19-.746.15-1.16.2zm367.54 139.08-.59-163.86-8.67 7-55.51 46.79.58 162zm-26.23-165.2-24.11-15.27-4.18-1.69c-5.91 11.52-13.39 23-22.66 27.88-5.44 2.88-12.22 4.34-20.16 4.34-11.13 0-24.75-2.91-37.35-8-10-4-23.3-11-30.26-21.34-4.9-7.29-6.64-17.77-5.31-32.92l-21.78 10.93-19-15.8-11.42-10.53-9.16 1-20.45 17.83-11-11.7h-24.21l-17.61 32-5.7-7.2-4.42 4.85-10.76 16.35-12.29 4.91L97.611 256h-12.2l-2.776 6.005 76.9 8.21a8.15 8.15 0 0 1 2-2.9 8 8 0 0 1 10.31-.46 1.657 1.657 0 0 1-.14-.24c-4.955-8.368 6.459-16.62 12.87-9.375 6.412 7.245-3.167 17.571-10.87 11.635a8 8 0 0 1 1.12 2.89l22.62 2.44 168.54 20.57 51.49-43.38zm-28.34-57.73-36.88 20.79-7.14-41.47-28 32.51-18.13-46.11s-16.65 54.58-7 69c7.69 11.45 35.42 22.25 54.33 22.25 5 0 9.43-.76 12.67-2.48 13.8-7.31 30.15-54.49 30.15-54.49zm-317.08 270.8v-.2c0-3.77-8.21-6.83-18.33-6.83-10.12 0-18.33 3.06-18.33 6.83 0 3.21 6 5.9 14 6.63v.2c0 3.77 8.21 6.83 18.33 6.83 10.12 0 18.33-3.06 18.33-6.83-.01-3.21-5.98-5.9-14-6.63zm350 6.63c-10.13 0-18.33 3.06-18.33 6.83s8.21 6.83 18.33 6.83c10.12 0 18.33-3.06 18.33-6.83s-8.25-6.8-18.38-6.8zm40-16.28c-10.13 0-18.33 3.06-18.33 6.83s8.21 6.83 18.33 6.83c10.12 0 18.33-3.06 18.33-6.83s-8.22-6.83-18.34-6.83z',   // open-treasure-chest
    'box_\u4F20\u8BF4': 'M165.3 45.79c4.5 9.27 23.4 21.66 44.6 30.54 11.9 5.01 23.8 9 34.6 12.32-16.7-25.45-35.8-49.69-57.3-65.16-12.3-8.9-24.6 15.79-21.9 22.3zM444.7 25.6c-19.6 17.71-41.1 39.17-58.1 64.42 10.8-3.19 22.8-7.03 34.8-11.89 21.3-8.62 40.3-20.76 44.9-29.98 4.8-10.51-12.7-30.59-21.6-22.55zM263.5 84.68c6.6 11 11.5 21.12 17.5 32.92l-19.5-5.3c-4.9-1.3-11.5-3.2-19.1-5.5-.8 4.5-2.6 8.6-5.2 12.1 47.7-1.5 100.3-1.6 157.3 2.3-3.1-3.7-5.3-8.1-6.4-12.9-7.5 2.1-14 3.9-18.8 5.1l-19.6 5c5.6-10.7 11.7-22.65 17.6-32-36.4-2.41-68.7-2.78-103.8-1.72zm-73.7 4.06c-25.7 2-52.2 4.62-79.5 7.82C153 111 157.1 111.6 193.6 120.6c-4.4-5.1-7-11.7-7-18.8 0-4.65 1.2-9.11 3.2-13.06zm17.4 5.92c-1.6 1.85-2.6 4.39-2.6 7.14 0 6.1 4.6 10.6 10.1 10.6 6.9-1.7 10-6 10.1-11.3-5.8-1.95-11.7-4.07-17.6-6.44zm235.8 1.5c.5 1.99.7 4.04.7 6.24 0 8.8-4 16.8-10.3 22.1 15.6 1.6 31.6 3.5 47.9 5.8L459 99.65c-5.2-1.2-10.5-2.41-16-3.49zm-19 .28c-6.3 2.41-12.5 4.56-18.5 6.46.3 5.9 4.8 10.1 10.1 10.1 5.5 0 10.1-4.5 10.1-10.6 0-2.3-.6-4.25-1.7-5.96zM30.62 235.6c26.49-42 57.67-79.7 87.78-117.8C37.98 85.89-4.308 156.6 30.62 235.6zM136.7 124c-34.8 43.6-70.14 86-98.33 133.4 2.71 7.2 5.54 14.5 8.35 21.9 34.39-49.8 67.78-100.9 113.68-146.8-8.2-3-16.2-5.9-23.7-8.5zm150.1 11.9c7.1 18.9 14.6 37.7 28.5 54.9 6.1-18.8 13.1-37.4 24.8-54.4-19.2-.3-36-1-53.3-.5zm-7.1 0c-17.4.2-34.2.6-50.4 1.2 4 30 8.5 60 26.8 87.3 3-29.5 10-58.9 23.6-88.5zm71.5.9c11 16.2 15.7 34.2 20.2 52.3 15-16.7 20.8-33.3 24.2-50-15.1-1.1-29.9-1.8-44.4-2.3zm-128.2.5c-18.7.7-43.6 1.7-43.6 1.7-2.3 2.1-4.5 4.3-6.7 6.4 3.6 17.5 11.1 34.4 21.2 50.9 6.9-19.6 16.1-39.3 29.1-59zm181.2 2.4c10.2 21.2 12.1 64.5 14.2 84.4 19-15.2 25.4-57.2 29.8-80.2-14.9-1.7-29.6-3.1-44-4.2zm50.4 5c8.6 15.6 16.6 31.4 13.3 52.6 17.3-14.7 22.7-30.8 25.8-47.2-13.2-2.1-26.2-3.9-39.1-5.4zm-298.9 18.7c-8.1 8.8-15.8 17.9-23.2 27.2 11.4 15 30.8 17.9 48.4 19.4-14-14.3-21.7-29.9-25.2-46.6zm-28.5 33.9c-9.1 11.6-17.7 23.3-26.1 35.2 9.3 7.7 20.8 11.9 33.6 13.8-4.8-15.8-7.8-32-7.5-49zm283 46.1c-3 20.2-8.3 57.5-16.4 82.1 15.2-1 30.4-2.3 45.6-3.8-6.1-23.6-17.6-59.9-29.2-78.3zm-156.3.6c-13.2 19.5-30.2 57-33.8 80.6 17.4 1.4 34.7 2.4 52.1 3-8.9-24.7-13.4-62.9-18.3-83.6zM108 260.5c-17.86 10.2-25.35 23.9-33.41 37.4 11.97 3.5 24.21 6.9 36.71 10.1-4.5-15.9-6.3-31.7-3.3-47.5zm37.1 0c-12 16.2-25 32.3-29.7 48.5 14.5 4.1 24.6 5.7 38.2 7.8-8.9-18.8-7.9-37.5-8.5-56.3zm318.4 3.2c-3.3 19.5-7.6 38.7-16.1 57.2 12.5-1.3 25.1-2.7 37.6-4.3l1.8-.3c-3-19.4-13.1-36.1-23.3-52.6zm-265.7 3.9c-16.8 17-25.5 33.8-34 50.7 16 2.2 32 4.1 47.9 5.5-9.6-17.1-13.3-36.2-13.9-56.2zm161.3 3.3c-5.9 19.2-14 38.3-23.6 57.1 16.7-.4 33.4-1 50.1-2-7.4-18.7-16-37-26.5-55.1zm-55 .8c-9.7 18.7-17.2 37.4-23.7 56.1 15 .4 30 .5 45 .4-8.5-18.6-16-37.3-21.3-56.5zM51.96 309.8c-3.76 16.6-6.09 34.7-6.86 52.6 14.38 31.4 29.54 64 44.46 90l7.81 3.2 36.83-43.1c.6-26.5 3.2-53 8.1-78.9-32.1-6.9-61.94-14.9-90.34-23.8zm426.14 25.7c-36.3 4.4-72.5 7.6-108.8 9.3v109.3c-35.6 8-74.8 4.3-105.8-.1V345.2c-34.4-1.5-68.8-4.5-103.2-9.4-4.6 23.9-7.2 48.4-8 73.1l56.2 75.7c75.3 7.2 148.2 6.5 220 1.4l52-70.9c.8-26.7.6-53.3-2.4-79.6zm-126.8 10c-23.3.7-46.5.9-69.8.3v92.5c23.3 3.3 45.9 5.5 69.8 1.3zm-34.2 15.7c7.7 0 13.9 6.9 13.9 15.4 0 6.3-3.4 11.9-8.6 14.3L331 423h-27.7l8.6-32.1c-5.2-2.4-8.6-8-8.6-14.3 0-8.5 6.2-15.4 13.8-15.4zM46.78 407.9c.22 10.1-.82 19 2.15 28l14.29 5.8c-5.68-11-11.12-22.4-16.44-33.8zm105.42 31c.3 13.2 1.1 26.3 2.3 39.3 9.9 1.4 19.8 2.7 29.7 3.9zm-18 1.1-19.4 22.7 21 8.5c-.8-10.3-1.4-20.7-1.6-31.2zm345 7.4-27 36.8c8.5-.7 16.9-1.5 25.3-2.3.5-11.5 1.1-23 1.7-34.5z',   // mimic-chest
    'box_\u53F2\u8BD7': 'M92.656 19.188v41.5h331.72v-41.5H92.655zM119.5 79.374V433.53h22.28V79.376H119.5zm46.594 0c3.212 43.324 13.312 82.022 27.78 110.906 17.685 35.304 40.845 54.75 64.064 54.75 23.218 0 46.346-19.446 64.03-54.75 14.47-28.883 24.57-67.58 27.782-110.905H166.094zm209.156 0V433.53h22.28V79.376h-22.28zm-117.313 185.22c-23.218 0-46.378 19.415-64.062 54.717-14.835 29.614-25.098 69.562-28.03 114.22H350c-2.933-44.658-13.197-84.606-28.03-114.22-17.686-35.302-40.814-54.718-64.033-54.718zM92.657 452.218v41.467h331.718V452.22H92.655z',   // hourglass
    'box_\u795E\u8BDD': 'M257.688 20.375c-38.528 0-74.835 12.49-107.282 34.813h-54.25V460.5h53.907c32.555 22.454 69.036 35.063 107.625 35.063 38.588 0 75.044-12.61 107.593-35.063h53.908V55.188H364.97c-32.447-22.323-68.754-34.812-107.283-34.812zM123.155 84.28H392.28v347.877H123.157V84.28zm18.688 18.69v108.718l126.844-108.72H141.844zm200.437 0L141.845 274.78v56.626l231.75-198.687v-29.75H342.28zm31.314 140.093L174.53 413.469h46.532l152.532-128.376v-42.03zm0 66.468-123.5 103.94h123.5V309.53z'   // mirror-mirror
  };

  // 默认占位图标 (简单方块)
  const DEFAULT_SVG_PATH = 'M64 64h384v384H64z';

  // ==================== 技能 SVG 图标系统 ====================
  // 按类型(主动/召唤/特殊) × 阶位(基础/转职/进阶/必杀/奥义, 觉醒一/二/三) 配置通用图标
  // 每个图标对应一个 SVG path 的 d 属性值，viewBox 统一为 "0 0 512 512"

  const SKILL_SVG_PATHS = {
    // ========== 主动技能 (Active) ==========
    // 主动技能图标风格：攻击性、动态感、武器相关
    \u4E3B\u52A8: {
      \u57FA\u7840: 'M43.53 15.75c-15.73 0-28.31 12.583-28.31 28.313 0 14.086 10.092 25.644 23.5 27.906L42.687 68 68.81 41.906l2.626-2.625C69.188 25.86 57.63 15.75 43.53 15.75zm33.72 44.125-17 17c15.885 39.37 43.45 66.684 78.75 87.406a512.629 512.629 0 0 1 25.438-24.936c-22.488-35.103-51.535-62.294-87.188-79.47zM322.594 79.03l-51.25 4.314c-79.356 48.134-143.878 108.1-186.72 186.53l-4.31 51.47 44.155-18.656-2.94-34.094-.25-3.063 1.626-2.624c35.94-58.47 79.93-109.41 141.5-141.25l2.406-1.25 2.688.25 34.125 2.906 18.97-44.53zm-62.438 66.376c-10.008 5.886-19.5 12.338-28.562 19.313 46.688 47.93 87.208 108.588 114.72 166.5l11.248 23.717-23.718-11.28c-57.995-27.554-117.918-67.57-165.688-113.907a497.06 497.06 0 0 0-20.625 29.28c101.918 94.91 227.05 177.304 347.845 234.69-57.063-120.125-140.038-246.18-235.22-348.314zm-43.03 31.22c-13.37 11.703-25.72 24.58-37.282 38.436 39.36 38.452 88.085 72.83 136.687 98.844-26.054-48.633-60.754-97.847-99.405-137.28z',   // 基础攻击 - 匕首
      \u8F6C\u804C: 'm491.844 22.533-83.42 14.865L196.572 249.25c3.262 4.815 5.37 10.72 5.37 16.932 0 5.863-1.71 11.35-4.643 15.996a52.936 52.936 0 0 0-16.027-2.477c-15.724 0-29.904 6.89-39.69 17.796l-9.112-9.113 17.237-17.237a545.915 545.915 0 0 1-13.19-17.6l-19.443 19.44-13.215-13.215 21.828-21.827a548.134 548.134 0 0 1-12.792-20.068L72.093 258.68l58.314 58.314a52.94 52.94 0 0 0-2.49 16.063 52.86 52.86 0 0 0 4.592 21.564l-72.14 72.14-14.56-14.56L21.013 437l14.558 14.56-8.607 8.608 27.246 27.246 8.606-8.61 14.56 14.56 24.798-24.8-14.557-14.556 72.158-72.16a52.885 52.885 0 0 0 21.498 4.562 52.94 52.94 0 0 0 16.063-2.49l58.363 58.363L296.5 401.48a548.745 548.745 0 0 1-20.068-12.793l-21.83 21.83L241.39 397.3l19.442-19.44a550.258 550.258 0 0 1-17.603-13.194l-17.238 17.238-9.16-9.16c10.905-9.785 17.795-23.965 17.795-39.69 0-5.346-.806-10.51-2.285-15.39 4.703-3.04 10.288-4.817 16.265-4.816 6.21 0 11.776 1.77 16.52 4.955L476.98 105.95l14.864-83.417zm-66.227 53.012 13.215 13.215-191.684 191.68-13.214-13.213L425.617 75.545zM181.273 298.39c19.257 0 34.665 15.41 34.665 34.665 0 19.256-15.408 34.666-34.665 34.666-19.256 0-34.666-15.41-34.666-34.665s15.41-34.666 34.666-34.666z',   // 进阶战斗 - 阔剑
      \u8FDB\u9636: 'm311.313 25.625-23 10.656-29.532 123.032 60.814-111.968-8.28-21.72zM59.625 50.03c11.448 76.937 48.43 141.423 100.188 195.75a3267.323 3267.323 0 0 0 42.718-29.405c-22.156-27.314-37.85-56.204-43.593-86.28-34.214-26.492-67.613-53.376-99.312-80.064zm390.47.032C419.178 76.1 386.64 102.33 353.31 128.22c-10.333 58.234-58.087 112.074-118.218 158.624-65.433 50.654-146.56 92.934-215.28 121.406l-.002 32.78c93.65-34.132 195.55-81.378 276.875-146.592 79.035-63.378 138.329-143.063 153.41-244.375zm-236.158 9.344-8.5 27.813 40.688 73.06-6.875-85.31-25.313-15.564zm114.688 87.813C223.39 227.47 112.257 302.862 19.812 355.905V388c65.917-27.914 142.58-68.51 203.844-115.938 49.83-38.574 88.822-81.513 104.97-124.843zm-144.563 2.155c7.35 18.89 19.03 37.68 34 56.063 7.03-4.98 14.056-10.03 21.094-15.094-18.444-13.456-36.863-27.12-55.094-40.97zM352.656 269.72c-9.573 9.472-19.58 18.588-29.906 27.405 54.914 37.294 117.228 69.156 171.906 92.156V358.19c-43.86-24.988-92.103-55.13-142-88.47zm-44.906 39.81c-11.65 9.32-23.696 18.253-36.03 26.845 70.326 45.135 149.33 79.775 222.935 106.375v-33.22c-58.858-24.223-127.1-58.727-186.906-100zm-58.625 52.033-46.188 78.25 7.813 23.593 27.75-11.344 10.625-90.5zm15.844.812L316.343 467l36.47 10.28-3.533-31.967-84.31-82.938z',   // 属性打击 - 剑击
      \u5FC5\u6740: 'M386.97 17.688c-.678 24.347-8.144 49.282-22.19 71.843-37.465 60.192-112.748 86.84-181.874 69.907 5.208-2.31 10.233-4.83 15.03-7.593 39.057-22.5 57.284-55.454 54.314-91.688-7.388 21.814-24.62 41.314-50.22 56.063-48.047 27.68-118.01 31.687-187.468 16.936v37.375c41.04 8.176 82.086 9.6 118.563 3.47.365.25.726.503 1.094.75l.093-.03 3.28 2.124c32.687 21.385 79.955 25.336 123.75 16.28 43.797-9.054 83.514-31.274 101.126-57.343l4-5.905 6.75 2.28c39.1 13.354 75.938 17.096 119.06 14.94.718-.056 1.442-.098 2.158-.157v-39.125c-36.865 3.595-75.212.762-111.407-9.032 9.5-26.66 10.5-54.67 3.94-81.093zM323.75 191.28c-17.796 9.052-37.843 15.86-58.625 20.157-31.336 6.48-64.594 7.087-94.688-.53L251.28 305l-93.06 20.375L457.874 495.97 348.53 319.936l58.064-14.968-82.844-113.69z',   // 强力处决 - 闪电风暴
      \u5965\u4E49: 'M222.25 51.813c-59.778.797-102.472 36.19-97.47 91.593-175.105 173.99-42.24 388.292 82.72 301.281 234.398 24.897 320.07-138.203 253.688-215.875-68.157-127.71-166.197-177.97-238.938-177zm35.28 54c59.782-.537 138.234 35.254 194.314 113.593-32.668-28.783-91.096-41.137-175.594-17.906 233.673-4.713 159.012 242.056-65.813 241.094 23.605-17.352 46.84-45.562 67.563-86.97-141.047 157.87-264.124-48.664-152.094-203.78 6.14 35.83 31.486 79.165 83.5 126.5-75.762-109.73-29.625-171.834 48.125-172.53zm20.314 112.03c-28.427-.322-54.126 19.32-60.375 48.188-7.143 32.992 13.82 65.547 46.81 72.69 32.992 7.14 65.516-13.823 72.658-46.814 7.14-32.99-13.822-65.545-46.813-72.687a61.062 61.062 0 0 0-12.28-1.376z',   // 终极爆发 - 原子斩击
      \u89C9\u9192\u4E00: 'M107.5 18c40.728 58.21-63.708 25.914-88.03 2.47 1.058 40.082 100.03 99.633 147.374 72.124C195.904 75.71 136.984 22.936 107.5 18zm97.75 57.28.875 1.47c120.364 99-4.023 175.247-64.97 48.78 15.823 82.506-78.425 44.2-89.655-30.655C-13.17 230.463 172.715 231.293 178.438 324c3.23 52.3-77.82 19.908-113.875-48.844C308.49 797.09 814.024 262.64 205.25 75.28zm134.97 136.376c44.577 0 85.52 18.708 109.56 52.5 43.656 75.614-63.777 27.4-70.717-8.844-21.45 58.675 101.883 114.72 16 170.375 25.962-34.188 2.345-113.552-87.875-109.125 116.512 72.473 42.326 206.9-19.688 93.157 1.306 35.083 11.99 54.83 27.156 64.436-60.89-11.955-107.03-65.528-107.03-129.906 0-39.06 16.94-74.22 43.874-98.5 1.674 61.897 83.61 37.656 115.97 62.344-11.544-60.34-56.022-59.933-82.72-84.28 16.883-7.803 35.67-12.158 55.47-12.158zM234.72 309a44.022 44.022 0 0 0-4.064.25c26.032 6.737 74.684 83.827 33.875 61.75 3.41 14.6 43.038 41.75 57.5 21.156 18.816-26.79-44.374-83.634-87.31-83.156z',   // 觉醒之力 - 燃烧流星
      \u89C9\u9192\u4E8C: 'M320.063 19.72c-72.258 14.575-19.248 71.693-74.344 108.81 4.846-.49 9.746-.702 14.655-.624 16.288.26 32.785 3.72 48.594 10.72a126.431 126.431 0 0 1 14.25 7.405c12.107-47.476-37.103-96.38-3.158-126.31zM136.75 44.47c-40.76 61.357 36.984 64.33 24.406 129.405 17.407-21.255 41.17-35.9 67.156-42.313-25.006-42.138-94.4-41.924-91.562-87.093zm297.313 75.405c-32.547.872-45.475 46.314-96.594 36.22 21.35 17.42 36.034 41.25 42.467 67.31 42.306-24.92 42.053-94.466 87.282-91.624-13.43-8.92-24.06-12.15-33.158-11.905zm-177.97 26.656c-23.656.46-46.53 8.82-64.906 23.626l18.657 36.156L170 193.156a107.628 107.628 0 0 0-9.406 16.938c-8.726 19.708-11.002 40.59-7.78 60.344l44.78 2.125-34 30.312c10.798 20.622 28.414 37.852 51.406 48.03a107.842 107.842 0 0 0 9.313 3.626l24.53-38.25 9.095 43.814c27.3.075 53.737-10.387 73.593-29.188l-19.186-37.125 38.406 12.658a108.49 108.49 0 0 0 5.03-9.938c9.746-22.01 11.457-45.498 6.44-67.22l-37.626-1.75 27.687-24.718c-10.83-20.194-28.236-37.07-50.874-47.093a107.405 107.405 0 0 0-4.125-1.72l-25.874 40.313-9.906-47.75c-.5-.016-1-.023-1.5-.032-1.3-.02-2.61-.024-3.906 0zM133.407 186.5c-41.652.725-82.483 34.847-108.72 5.094 14.573 72.234 71.664 19.3 108.783 74.312-2.154-20.972.934-42.758 10.06-63.375a126.36 126.36 0 0 1 7.345-14.093c-5.822-1.47-11.642-2.038-17.47-1.937zm249.5 53.97a124.649 124.649 0 0 1-10.03 63.624l-.188.375a126.38 126.38 0 0 1-7.22 13.78c47.524 12.244 96.507-37.137 126.47-3.156-14.603-72.388-71.92-19.04-109.032-74.625zM136.53 283.405c-42.123 25.014-41.928 94.37-87.093 91.53 61.422 40.803 64.322-37.123 129.594-24.342-21.344-17.385-36.03-41.167-42.5-67.188zm219.064 48.906c-17.406 21.46-41.236 36.24-67.344 42.72 24.944 42.263 94.497 42.004 91.656 87.218 40.867-61.52-37.402-64.358-24.312-129.938zM193.406 360.72c-12.047 47.456 37.087 96.33 3.156 126.25 72.305-14.587 19.195-71.79 74.47-108.908-21.04 2.204-42.898-.9-63.594-10.062a126.43 126.43 0 0 1-14.032-7.28z',   // 核心爆发 - 太阳
      \u89C9\u9192\u4E09: 'M393.5 19.53a57.415 57.415 0 0 0-8.656.626c-31.08 4.62-52.53 33.582-47.906 64.688 4.623 31.106 33.576 52.588 64.656 47.97a58.336 58.336 0 0 0 6.03-1.25c9.68 23.89 14.992 46.253 16.657 66.967-12.318 4.327-20.24 16.91-18.25 30.314 1.366 9.18 7.072 16.623 14.72 20.594-3.375 14.428-8.705 27.7-15.594 39.75-9.627 16.838-22.426 31.345-37.375 43.187 13.33-22.265 19.333-49.11 15.22-76.78-4.372-29.416-19.408-54.588-40.594-72.22-33.633-35.776-80.33-58.405-130.312-58.22-45.336.17-92.873 19.486-134.625 63.376a39.68 39.68 0 0 0-24.75-4.343c-21.767 3.236-36.77 23.528-33.532 45.313 3.238 21.785 23.483 36.83 45.25 33.594 21.766-3.236 36.8-23.528 33.562-45.313a39.775 39.775 0 0 0-6.656-16.843c38.472-40.475 80.822-56.944 120.844-57.093 21.038-.08 41.558 4.455 60.562 12.687-1.344-.05-2.678-.087-4.03-.093a117.003 117.003 0 0 0-17.69 1.282c-16.537 2.457-31.73 8.308-45 16.718-38.298 20.656-69.638 53.2-86.686 93.312-14.32 33.692-18.302 72.74-8 113.813-16.41 6.933-28.73 22.277-30.906 41.25-3.215 28.02 16.88 53.32 44.874 56.53 27.996 3.213 53.317-16.886 56.532-44.906 3.215-28.017-16.88-53.35-44.875-56.562-2.508-.288-4.99-.357-7.44-.28-9.626-37.47-5.866-72.288 7-102.564 5.206-12.245 11.944-23.753 19.94-34.342-4.43 15.467-5.71 32.107-3.19 49.062a119.7 119.7 0 0 0 1.282 7.03c7.884 58.165 40.39 112.06 91.97 141.658 45.803 26.28 106.342 32.7 175.75 6.75 8.357 11.38 22.54 17.875 37.468 15.656 21.484-3.194 36.32-23.216 33.125-44.72-3.196-21.5-23.203-36.35-44.688-33.155-21.484 3.192-36.32 23.215-33.125 44.717.015.096.048.187.063.282-64.737 24.18-118.595 17.612-159.313-5.75-23.945-13.74-43.422-33.523-57.625-56.783 23.992 18.134 54.95 26.988 87.032 22.22a116.553 116.553 0 0 0 23.686-6.126c46.562-11.748 88.206-40.568 112.5-83.06 8.058-14.095 14.142-29.657 17.844-46.5 14.273-3.006 23.925-16.652 21.75-31.282-1.56-10.494-8.8-18.77-18.125-22.125-1.686-23.377-7.498-48.395-18.156-74.657 17.774-11.842 28.13-33.24 24.78-55.78-4.19-28.19-28.373-48.48-56-48.595zM268.437 185.47l12.063 54 46.625-29.564-29.375 46.313 53.594 12.03-53.875 12.063 29.686 46.75-46.687-29.625-12.033 53.75-12-53.594-46.468 29.5 29.655-46.78-54-12.064 53.72-12.03-29.376-46.314 46.436 29.438 12.03-53.875zm-.156 71.28c-6.89 0-12.25 5.39-12.25 12.28 0 6.894 5.36 12.283 12.25 12.283 6.892 0 12.283-5.39 12.283-12.282 0-6.89-5.39-12.28-12.282-12.28z'    // 宇宙毁灭 - 黑洞
    },

    // ========== 召唤技能 (Summon) ==========
    // 召唤技能图标风格：生物、魔法阵、召唤物
    \u53EC\u5524: {
      \u57FA\u7840: 'M255.875 19.47c-33.142 0-59.844 26.822-59.844 60.186 0 33.364 26.703 60.156 59.845 60.156 33.142 0 59.875-26.792 59.875-60.156S289.017 19.47 255.875 19.47zm-50.688 120.343c-2.908 1.23-5.658 2.53-8.187 3.937-14.467 8.046-21.47 17.86-21.47 27.094 0 9.234 7.003 19.08 21.47 27.125 14.467 8.044 35.51 13.436 58.875 13.436 23.365 0 44.408-5.392 58.875-13.437 14.467-8.047 21.47-17.892 21.47-27.126 0-9.234-7.003-19.048-21.47-27.094-2.53-1.406-5.28-2.708-8.188-3.938-13.696 11.647-31.392 18.688-50.687 18.688-19.3 0-36.996-7.034-50.688-18.688zm78.875 87.906c-8.948 1.54-18.394 2.374-28.187 2.374A166.87 166.87 0 0 1 229 227.937a74.718 74.718 0 0 1 4.906 21.656c2.456 33.554-17.04 69.573-58.47 93.594l-.155.093-.155.095c-20.062 10.653-30.28 24.056-30.28 36.97 0 12.9 10.28 26.46 30.343 37.217 20.062 10.76 48.86 17.844 80.75 17.844s60.687-7.085 80.75-17.844c20.062-10.758 30.343-24.318 30.343-37.218 0-13.127-10.773-26.656-31.655-37.406l-.22-.125-.186-.094c-40.344-23.394-58.705-59.676-55.908-93.22a78.538 78.538 0 0 1 5-21.78zM128.845 395.655c-5.592 3.72-10.256 7.61-13.875 11.53-6.9 7.48-9.94 14.64-9.94 21.845 0 7.206 3.04 14.397 9.94 21.876 6.898 7.48 17.6 14.852 31.28 21.125 27.36 12.547 66.42 20.69 109.625 20.69 43.206 0 82.295-8.143 109.656-20.69 13.682-6.27 24.352-13.644 31.25-21.124 6.9-7.48 9.97-14.67 9.97-21.875 0-7.204-3.07-14.363-9.97-21.842-3.597-3.902-8.238-7.767-13.78-11.47-5.638 15.6-19.584 28.706-37.5 38.313-23.533 12.62-54.947 20.095-89.563 20.095-34.615 0-66.06-7.474-89.593-20.094-17.94-9.62-31.887-22.747-37.5-38.374z',   // 小型生物 - 棋子
      \u8F6C\u804C: 'M179.3 38.94C154.7 77.7 142.7 139.7 168.4 185.9l-16.3 9.2c-6.7-11.9-11.2-24.4-13.9-37.2-34.5-6.3-69.42-7.5-104.98-2.1 34.07 10.1 52.77 23.7 76.68 46.7-26.82 9.7-60.25 30.2-92.93 70.2 35.47-8.8 64.83-11.5 89.43-6.3-36.94 22.5-64.06 56.1-88.34 114.1 35.9-17.2 64.89-18.8 102.94-18.8-23.07 32.7-35.27 77.2-36.31 112.8 24.51-26 57.61-60.2 87.21-79 3 29.9 15 58.3 35.9 85.3-.2-43.9 10.3-88.3 31.6-133.4-18.8 9-32.4 18.1-49.9 29.3 6.2-27.9 12.4-55.8 18.7-83.7-23.3 2.4-39 10-60.5 18.5 16.3-33.1 32.7-66.1 49.1-99.2l16.8 8.3-28.4 57.4c18.4-4.4 28.7-4.1 45.7-1.3-4.5 20.4-9 40.7-13.6 61 65.3-36.2 148.3-45.9 226.7-50 7.6-12.9 13.8-24.2 18.8-34.8l-6.3-24.4-24.4 30.8-7.8-27.5-22.5 29.2-7.5-26.1-23.9 31.5-7.7-28.2-23.8 31.4 1.2-41.1 22.6-42.7 7.6 28.3 23.9-31.5 7.6 28.2 23.5-30 6.5 26.9 24.5-30.8 7.8 27.5 24.6-32c2.3-10.8 4.6-22.4 7.4-35.7-55.5-3.7-106.3 4.8-154 9.8-38-20.8-80.8-26.8-121.9-18.5-13.6-29.69-27.2-59.38-40.9-89.06zM325.5 158.3c-4.5 14.2-13 18.3-24.7 20.6-16.1-4.4-28.3-15.5-34.4-30.2 20.4-3.8 42.4 3.4 59.1 9.6z',   // 猛兽 - 狼头
      \u8FDB\u9636: 'M142.026 16.89C94.242 38.888 62.71 74.257 62.71 113.927c0 26.11 13.42 50.288 36.22 70.04-11.664 25.398-18.99 53.91-20.81 84.212 17.194.562 33.53 4.205 48.192 11.7 41.566 21.25 61.083 66.944 57.787 121.093a286.662 286.662 0 0 0 23.122 4.58c.894-16.76.83-33.468-.496-50.122l18.63-1.485c1.438 18.035 1.466 36.014.458 53.938 8.022.76 16.14 1.21 24.322 1.382V353.03h18.687v56.13c7.83-.25 15.693-.755 23.565-1.514-.995-17.845-.96-35.745.47-53.7l18.63 1.485c-1.323 16.597-1.39 33.247-.504 49.95 7.307-1.07 14.6-2.355 21.863-3.843-3.467-54.395 16.04-100.333 57.748-121.656 14.66-7.497 30.998-11.142 48.19-11.702-1.843-30.716-9.343-59.594-21.284-85.252 22.08-19.56 35.044-43.346 35.044-69 0-39.67-31.532-75.04-79.316-97.035C386.283 33.46 394.32 53.31 394.32 74.27c0 42.688-31.51 79.614-77.026 97.146l-6.14-14.3c11.148-4.44 21.233-10.197 29.876-16.964 10.1-7.905 18.202-17.087 23.91-27.154-29.85-25.333-66.642-40.283-106.488-40.283-40.34 0-77.554 15.314-107.6 41.223 5.674 9.7 13.588 18.555 23.372 26.214 9.67 7.57 21.145 13.877 33.894 18.49l-6.125 14.264c-47.677-16.863-81.06-54.696-81.06-98.636 0-20.96 8.038-40.81 21.093-57.377zm10.286 183.128c.054-.004.1.004.127.037 18.414 23.35 51.93 39.697 91.086 43.162-5.892 19.698-26.99 34.53-52.67 34.53-30.21 0-55.148-20.584-55.148-45.517.002-12.465 6.205-23.997 16.11-32.173.083.094.33-.027.494-.04zm211.668.002c.053-.003.1.006.138.04 9.907 8.175 16.112 19.707 16.112 32.173 0 24.93-24.937 45.515-55.15 45.515-25.68 0-46.776-14.83-52.67-34.53 39.156-3.466 72.673-19.813 91.087-43.16.112.085.322-.03.483-.038zM258.4 244.174c5.625 27.42 13.928 54.84 32.91 82.26-20.274 5.432-44.818 5.627-65.82 0 17.968-27.42 26.834-54.84 32.91-82.26zm-76.31 175.54c-2.34 15.4-6.413 31.3-12.25 47.372a168.84 168.84 0 0 0 27.663 14.637c3.627-19.225 6.537-38.376 8.33-57.455a309.037 309.037 0 0 1-23.744-4.553zm152.802.48a409.42 409.42 0 0 1-22.526 3.888c1.777 18.972 4.655 38.015 8.248 57.13a169.154 169.154 0 0 0 26.452-14.126c-5.776-15.906-9.824-31.644-12.174-46.893zm-41.094 6.115c-8.335.8-16.668 1.323-24.975 1.58v65.694a157.874 157.874 0 0 0 33.973-6.01c-3.898-20.343-7.058-40.766-8.998-61.265zm-69.402.237c-1.953 20.54-5.13 41.002-9.043 61.385a157.903 157.903 0 0 0 34.783 5.773v-65.713a349.206 349.206 0 0 1-25.74-1.445z',   // 怪物 - 恶魔头骨
      \u5FC5\u6740: 'M345.594 20.28c-11.443.087-23.37 1.194-36.094 3.845 33.485 7.004 54.532 21.844 65.844 39.22-15.476-2.647-30.64-4.472-45.47-5.532L311 40.374l-19.28 16.438c-7.537.167-14.98.55-22.314 1.156L239.97 41.78l-14.907 22.814a308.27 308.27 0 0 0-23.844 6.22l-29.47-14.97-11.313 30.75c-8.783 4.197-17.31 8.868-25.593 13.937l-32.688-5.31-.47 29.03a293.382 293.382 0 0 0-18.374 16.656H48l3.563 36.656c-4.38 5.908-8.603 12.045-12.688 18.375L18.47 192.25v39.5c-.012.02-.022.042-.032.063V493.28h18.5c23.523-92.965 94.565-130.4 168.968-85.25 42.127 25.566 93.783 62.296 149.063 41.158a64.325 64.325 0 0 1-6.908 22.562l95.344 19.188c2.99-7.75 5.584-15.712 7.625-23.563-3.557 2.29-10.352 4.79-19.78 3.313-41.302-6.47-33.15-54.034-.53-58.407 10.915-1.456 21.15 3.22 27.56 11.25l18.283-38.874c-68.1 6.078-129.61-30.834-197.47-16.687 35.468 7.415 56.983 23.64 67.75 42.342a150.88 150.88 0 0 1-21.28.157l-10.813-10.25-13.625 6.436a127.746 127.746 0 0 1-17.313-5.75l-7.718-15.47-10.906 5.97c-7.152-4.38-13.924-9.414-20.344-15.062l-1.813-26.75-19.436 5.03c-7.508-7.63-15.15-13.68-22.875-18.343l-1.282-19.75-23.875 9.408c-11.712-2.7-23.455-2.622-35.063-.25 44.223-90.392 134.06-92.4 180.813-64.563-5.227 5.68-11.388 10.355-18.125 13.78l66.562 70.908c6.928-4.58 13.63-9.564 19.844-14.782-4.228-.204-14.15-5.01-17.47-8.06-34.53-31.74 7.1-63.854 32.876-48.626 9.484 5.603 15.366 14.898 15.938 25.156l34.75-23.875c-59.015-34.522-85.098-97.445-148.594-125.25 23.092 24.968 31.707 49.115 30.97 69.75-8.93-6.752-18.606-12.1-28.845-16.188l-13.845-21.25-18.188 12.75a163.521 163.521 0 0 0-15.78-1.5l-19.094-18.093-15.25 19.687a223.404 223.404 0 0 0-23.844 4.564l-15.75-13-9.75 20.812a268.108 268.108 0 0 0-20.782 8.594l-23.594-8.28-8.625 25.874c-12.263 7.768-23.966 16.49-34.876 26.062C124.307 122.443 296.518 88.99 384.938 108.562a64.378 64.378 0 0 1-6.47 19.344l95.344 19.188c2.99-7.75 5.585-15.71 7.625-23.563-3.558 2.29-7.502 5.33-11.968 4.72-46.308-6.31-43.81-54.725-8.345-59.813 10.903-1.57 21.15 3.193 27.563 11.22 1-10.184 1.808-35.654 2.187-45.907-55.332 4.938-95.695-13.84-145.28-13.47z',   // 巨型生物 - 九头蛇
      \u5965\u4E49: 'M200.947 18.686c-6.98.087-14.64.774-22.85 1.9 27.57 20.468 51.098 45.25 67.594 70.527 1.66 0 3.312.012 4.958.047 18.066.39 35.487 2.906 53.217 7.2-15.695-28.457-29.935-50.19-47.45-63.22-13.817-10.278-30.063-16.168-52.52-16.454-.967-.013-1.95-.013-2.948 0zm-91.66 22.96c-.73-.002-1.46.006-2.195.022-14.045.31-29.36 3.92-46.86 11.13 56.18 18.807 106.985 50.468 133.907 83.585 18.377-5.13 29.44-14.72 36.454-28.817C195.84 78.18 168.118 56.19 140.65 46.96c-10.168-3.418-20.433-5.306-31.363-5.315zm-.203 52.786c-39.42 6.758-74.73 31.854-87.822 74.19v322.345h212.73C100.352 442.58 61.19 206.49 187.115 230.104c5.838-14.164 9.92-28.027 11.018-41.465l18.627 1.522c-1.684 20.592-8.828 40.49-18.033 59.943-.732 2.035-1.472 4.12-2.186 6.063 32.842 85.24 113.77 160.69 169.495 168.197.915.033 1.905-.002 2.953-.09 17.016 1.035 35.86-4.222 52.21-22.304l7.984-8.83-10.473-5.658c-6.507-3.515-14.29-7.094-18.167-10.925-1.938-1.916-2.793-3.47-3.074-5.194-.282-1.725-.13-4.227 2.23-8.578l10.673-19.656-21.484 6.222c-6.304 1.825-17.305-3.032-23.224-10.71-2.96-3.84-4.408-7.907-4.387-10.843.02-2.938.72-5.125 4.747-8.05l19.453-14.125-23.884-2.72c-9.974-1.137-16.37-6.658-19.17-12.294-2.802-5.634-2.312-10.084 1.375-13.31l12.204-10.677-15.358-5.205c-6.717-2.276-10.296-7.555-10.357-10.633-.028-1.373.238-2.666 1.843-4.476 10.93-2.39 21.258-.45 28.088 6.374 6.154 6.146 8.35 15.128 6.977 24.832 8.55-2.254 16.985-1.616 24.112 2.494 9.34 5.387 14.647 15.692 15.67 27.965 15.212-10.132 32.152-12.725 45.262-5.164 15.467 8.92 21.36 29.513 16.805 51.75 23.992-33.355 34.588-75.717 5.617-120.43-46.726-4.442-81.693-30.676-93.293-67.64-5.026-16.016-21.284-28.67-42-37.904l-.08.217c-29.74-10.823-55.575-17.35-82.604-18.733l.08.155c-2.294-.093-4.56-.16-6.762-.172-9.537 22.874-28.662 39.9-57.436 46.054l-5.906 1.262-3.576-4.864c-14.216-19.33-41.23-40.452-74.002-58.074zm156.215 65.26c27.927-.073 44.874 11.617 42.09 44.45-35.844 3.39-51.933-16.683-63.074-42.632 7.507-1.155 14.538-1.8 20.983-1.817zm48.407 66.363c3.708.07 7.14.994 10.014 2.812a35.171 35.171 0 0 0-4.16 3.543c-5.246 5.24-8.087 12.122-7.956 18.742.183 9.322 5.27 17.184 12.68 22.56-3.14 8.103-2.452 17.455 1.407 25.22 3.813 7.668 10.54 14.273 19.302 18.398-1.445 3.366-2.375 6.862-2.4 10.33-.062 8.407 3.38 16.042 8.273 22.39 6.792 8.81 16.862 15.936 28.026 17.91-.183 2.18-.204 4.333.133 6.407 1.05 6.444 4.515 11.66 8.38 15.48 3.41 3.37 7.19 5.892 10.798 7.993-6.345 4.792-12.414 7.056-18.618 7.79-6.515-7.937-9.71-19.084-9.41-31.454-11.767 6.177-24.21 7.156-34.12 1.44-14.668-8.46-19.393-29.036-13.187-50.33-11.336 2.77-22.13.92-29.187-6.132-8.875-8.865-9.535-23.626-3.094-37.95-3.676-.615-6.963-2.166-9.525-4.725-8.808-8.798-5.773-26.09 6.776-38.626 7.843-7.835 17.546-11.957 25.87-11.8z',   // 龙类 - 龙头
      \u89C9\u9192\u4E00: 'm88.418 17.17-66.12 475.242h18.866l66.12-475.242H88.42zm315.7 0 66.023 475.242h18.87L422.988 17.17h-18.87zm-56.26.24-132.422.37c-59.343 41.506-78.325 97.982-61.596 168.03-22.324-31.34-32.747-63.248-33.59-98.234l-26.684 191.78c1.05-3.64 2.25-7.31 3.653-11.012l-3.843 12.385-4.934 35.454c.41 37.954 18.614 69.416 40.91 87.406-18.52-6.774-35.355-15.287-49.25-27.445l-9.207 66.152c43.032 20.635 88.614 24.346 120.56 17.78-33.542 18.813-71.344 29.428-125.382 16.886l-2.13 15.3h217.568c73.664-14.515 117.318-55.617 129.045-89.216 3.54 30.568-2.754 60.093-37.473 89.215h73.242l-41.553-299.11c-15.226-35.307-51.106-59.122-74.695-59.718 10.876-3.615 21.615-5.918 32.305-5.78 11.61.15 23.16 3.2 34.76 10.56l-4.207-30.278c-21.365-18.958-46.472-31.023-68.92-35.954 6.54-.477 13.043-.73 19.513-.685 15.23.104 30.273 1.868 45.18 6.21l-4.224-30.398C331.8 45.105 287.813 60.384 263.44 79.407c13.68-23.55 44.533-47.68 84.417-61.998zm-81.323 33.065c-68.785 37.085-71.87 82.26-36.1 122.146-7.626-69.52 80.94-110.016 118.96-59.032-40.867-20.17-77.79 7.84-76.21 47.723 23.234-23.997 98.678-13.267 79.795 36.19-11.3-33.297-56.74-30.094-63.648-13.77-14.75 34.866 64.34 14.582 98.117 66.284-18.85-10.875-47.74.482-39.22 14.59 32.28 53.45 84.53 113.185 13.3 147.025 23.57-38.677 10.786-65.734-21.85-81.43 25.644 66.744-5.1 163.717-103.81 133.19 62.83-11.442 78.355-62.576 57.263-83.425-23.617 60.37-122.14 97.174-181.444 38.453 58.693 22.535 99.285 7.31 120.644-26.39-35.89 21.435-95.375 6.933-113.994-42.977 28.694 29.187 67.102 37.963 91.195 20.356 13.217-9.658 8.303-25.06-8.55-29.402-24.53-6.32-61.988-12.852-76.563-36.588 21.722 6.003 43.444 10.698 65.166-3.375-33.985-22.07-81.546-50.75-50.348-100.278 1.008 35.15 17.23 56.557 53.197 48.254 9.285-2.142 16.8-15.472 8.55-23.373-61.138-58.54-47.58-160.406 65.548-174.168z',   // 召唤法阵 - 魔法传送门
      \u89C9\u9192\u4E8C: 'M324.97 17.54c.03.034.057.07.087.106l-34.924 32.428 36.904-3.752-15.396 30.12 38.048-16.075c26.147 69.965.623 154.277-52.555 166.262-6.554-25.37-34.13-37.945-36.055-57.382.303.093.604.187.912.27a27.113 27.113 0 0 0 14.274-.07l25.138 22.89 20.653-16.377c-7.363 2.836-28.588-1.402-33.25-13.923a27.114 27.114 0 0 0 6.793-11.922c.485-1.813.757-3.635.86-5.445l11.524 22.777 5.22-16.94c7.625 5.575 12.474 13.605 11.49 21.136l16.673-29.4-72.14-29.56-58.057-48.03 17.1 31.25-48.206-19.753 35.14 31.237c-40.602 28.158-22.085 85.04-1.796 119.29-57.5-9.685-103.128-77.435-95.763-145.03l49.21-21.366-31.08-5.14 29.207-33.417-32.015 11.54c.037-.067.07-.135.107-.202-168.36 66.33-116.413 367-63.728 417.99-.19-1.317-.364-2.58-.54-3.855-14.922-56.244-20.375-125.624-17.5-190.53 3.02-68.237 14.834-131.16 36.794-169.522l16.22 9.283c-18.894 33.008-31.4 94.563-34.345 161.064-1.942 43.86.106 90.022 6.275 132.082 6.124 1.892 15.046 9.615 27.295 23.24-4.818-13.35-6.78-26.5-6.482-38.28 20.286 41.665 67.34 69.234 104.633 62.308 22.444-4.17 41.803-12.73 57.81-24.475l7.31 15.418c-20.068 5.036-22.807 32.635-14.737 55.112 1.748-19.882 11.36-29.794 21.73-32.303-6.598 15.867-4.698 30.623-3.117 44.158 10.15-12.147 21.47-23.793 23.628-39.354 8.738 7.332 12.317 21.49 1.194 39.057 26.32-15.473 31.565-41.994 7.978-57.685l-32.07-34.297c5.918-5.55 11.24-11.6 15.947-18.066l39.28 15.776c-3.942 13.69 5.833 31.512 19.77 43.31-8.055-17.288-4.826-30.08 2.562-37.103 1.63 17.39 10.64 29.193 18.733 40.064 2.73-15.665 6.79-31.493-.213-45.987 11.016 1.56 21.2 11.568 20.338 31.877 14.362-25.313 6.11-49.702-20.742-51.52l-71.135-9.892c12.757-22.982 18.676-49.823 17.015-77.475 14.188-34.708 50.058-11.816 54.523 49.16C394.924 262.27 434.58 304 426.324 367.13c11.808-23.38 21.835-35.013 29.862-36.247-10.772-91.925-40.458-191.57-77.637-250.748l15.823-9.942c50.328 80.106 85.112 220.65 84.88 331.547 42.403-115.912-2.347-356.61-154.282-384.2zm-29.458 476.913-.026.016-.015.05c.015-.02.027-.044.042-.067zm26.543-318.492h.01v-.007l-.01.008zm-53.348-41.716a9.127 9.127 0 0 1 2.652.313c4.774 1.28 7.467 5.945 6.187 10.72-1.28 4.776-5.943 7.47-10.72 6.19-4.775-1.28-7.468-5.943-6.188-10.72.96-3.584 3.823-5.993 7.21-6.435a8.66 8.66 0 0 1 .857-.068zM204.904 297.13c11.878-.2 22.637 6.756 26.172 22.487-.008 35.88-9.557 68.823-42.137 77.412-27.624 7.283-69.725-11.398-84.12-53.663 12.28-21.078 37.362-21.986 62.838 22.592-12.583-41.596 14.386-68.444 37.246-68.83z',   // 飞龙 - 翼龙
      \u89C9\u9192\u4E09: 'M254.885 21.08c-31.185 0-58.496 32.517-58.496 75.092 0 42.575 27.31 75.09 58.495 75.09 31.186 0 58.498-32.515 58.498-75.09S286.07 21.08 254.885 21.08zm-32.262 52.078h18.69v45.723h-18.69V73.16zm43.803 0h18.69v45.723h-18.69V73.16zm43.943 88.28c-13.86 17.468-33.346 28.51-55.485 28.51-21.33 0-40.192-10.257-53.938-26.626-11.126 4.16-20.024 11.688-27.67 22.285-9.668 13.403-16.88 31.75-21.923 52.71-4.735 19.677-7.546 41.513-9.202 63.61 7.876 4.015 14.466 9.84 19.61 16.782 6.746 9.102 11.316 19.966 14.56 31.75 3.395-11.403 7.95-21.896 14.324-30.75 5.08-7.054 11.502-13.04 19.155-17.183-4.61-9.605-7.21-20.688-7.21-32.29 0-34.46 22.86-64.393 53.572-64.393 30.713 0 53.572 29.934 53.572 64.392 0 10.913-2.3 21.368-6.408 30.565 8.922 4.012 16.312 10.29 21.96 17.91 6.942 9.368 11.577 20.603 14.837 32.784 3.426-11.803 8.064-22.662 14.633-31.785 4.46-6.194 9.956-11.564 16.41-15.587-1.083-23.328-3.275-46.454-7.752-67.144-4.568-21.113-11.505-39.48-21.326-52.777-8.29-11.223-18.313-18.974-31.72-22.764zM89.95 224.532c-16.32 0-31.497 15.67-34.386 37.99H79.81v18.687H56.083c3.874 20.57 18.353 34.73 33.867 34.73 15.513 0 29.992-14.16 33.866-34.73H98.5V262.52h25.834c-2.888-22.32-18.066-37.99-34.385-37.99zm166.212 0c-16.32 0-31.496 15.67-34.385 37.99h24.16v18.687h-23.642c2.92 15.51 11.873 27.37 22.75 32.27-6.347.482-12.23 1.242-17.117 2.2l-.028.007-.027.005c-9.335 1.772-16.13 6.7-22.06 14.937-5.93 8.236-10.528 19.833-13.745 33.25-5.746 23.972-7.066 53.275-7.297 79.29h23.503V392.12h18.69v103.025h61.906V392.12h18.687v51.048h21.91c-.044-26.343-.5-56.035-5.776-80.164-2.947-13.486-7.4-25.042-13.42-33.166-6.02-8.124-13.142-13.033-23.68-14.682l-.194-.03-.19-.038c-5.24-1.045-11.492-1.713-18.09-2.01 10.496-5.12 19.068-16.76 21.913-31.87h-25.403V262.52h25.92c-2.888-22.32-18.066-37.99-34.385-37.99zm165.992 0c-16.32 0-31.496 15.67-34.384 37.99h24.296v18.687h-23.78c3.875 20.57 18.354 34.73 33.868 34.73 15.514 0 29.993-14.16 33.867-34.73h-25.266V262.52h25.785c-2.89-22.32-18.066-37.99-34.386-37.99zm-294.564 91.6c-9.507 11.333-22.63 18.493-37.64 18.493-13.795 0-25.996-6.05-35.263-15.824-4.983 2.6-9.165 6.523-12.984 11.827-5.93 8.236-10.528 19.833-13.744 33.25-5.747 23.972-7.067 53.275-7.298 79.29h23.252V392.12h18.688v103.025h61.906V392.12h18.69v51.048h22.745c-.043-26.342-.5-56.035-5.775-80.164-2.948-13.486-7.4-25.042-13.422-33.166-5.115-6.902-11.032-11.474-19.156-13.707zm331.344 1.013c-9.432 10.746-22.22 17.48-36.78 17.48-14.395 0-27.065-6.574-36.465-17.11-6.246 2.505-11.26 6.852-15.768 13.114-5.93 8.236-10.528 19.833-13.744 33.25-5.747 23.972-7.066 53.275-7.297 79.29h22.927V392.12h18.69v103.025H452.4V392.12h18.688v51.048h22.498c-.018-26.37-.353-56.076-5.504-80.21-2.88-13.486-7.266-25.037-13.23-33.147-4.393-5.972-9.388-10.195-15.92-12.667z'    // 亡灵君主 - 仆从
    },

    // ========== 特殊技能 (Special) ==========
    // 特殊技能图标风格：被动、Buff、辅助、知识
    \u7279\u6B8A: {
      \u57FA\u7840: 'm102.53 26.063 90 345.75 289.22 23.25-90.03-345.72-289.19-23.28zm-18.968 1.406c-30.44 11.894-55.62 53.07-49.687 75.28l3.25 11.813c.654-1.722 1.345-3.44 2.063-5.157C49.102 85.688 65.734 62.636 89.56 50.5l-6-23.03zM94.44 69.187c-16.66 10.016-29.916 28.1-38 47.437-5.2 12.44-8 25.417-8.75 36.25v.03L112.56 388.5c.305-.572.593-1.148.907-1.72 10.585-19.223 27.804-37.623 51.06-48.405L94.438 69.187zM154 107.968l239.78 16.188-1.28 18.625-239.75-16.155L154 107.97zm46.03 34.407 5.657 8.875 14.188 22.313 39.03-15.25 7.595-2.938 3.97 7.094 16.28 29.124 4.313 7.72-7.438 4.717c-10.267 6.524-17.392 12.284-21.75 16.782-3.03 3.13-4.247 5.232-4.906 6.594 1.38.303 3.433.577 6.624.28 18.268-1.69 56.285-19.964 79-61.592l5.47-10.03 8.748 7.374 46 38.812 11.532 9.72-13.844 6-33.28 14.374c5.447 4.925 11.436 5.916 18.436 5.406 9.95-.724 21.427-6.07 29.125-11.063l10.158 15.657c-9.41 6.1-22.867 12.934-37.938 14.03-15.07 1.098-32.27-5.296-42.594-23.155l-5.25-9.095 9.625-4.156 30.44-13.157-26.033-22c-25.716 40.294-62.68 59.168-87.843 61.5-6.78.628-12.945.26-18.594-2.688-5.65-2.95-9.984-10.6-9-17.406.984-6.806 4.838-12.4 10.688-18.44 4.385-4.526 10.612-9.367 17.875-14.436l-8.188-14.656L219.5 193.75l-7.156 2.78-4.125-6.468L196 170.875c-6.308 7.158-9.485 14.528-9 21.406.654 9.28 7.854 21.054 30.594 33.69l-9.094 16.343c-25.688-14.273-38.877-31.016-40.125-48.72-1.248-17.703 9.393-33.013 23.5-44.562l8.156-6.655zm-5.968 118.188 239.782 16.156-1.25 18.655-239.78-16.188 1.25-18.625zm-24.75 96.25c-17.637 9.072-31.065 23.708-39.468 38.968-4.49 8.153-7.307 16.452-8.72 23.876l11.626 42.156 1.688.157c-3.824-27.514 11.358-60.383 41.187-80.97l-6.313-24.188zm26.22 34c-32.403 17.28-46.273 52.303-41.657 72.78l289.78 24.532c-5.298-7.743-8.625-17.827-8.592-28.313l-22.47-9.03 46.626-7.313-13.69-13.064c5.552-6.838 13.54-12.915 24.47-17.53l-274.47-22.063z',   // 基础知识 - 书本
      \u8F6C\u804C: 'm251.828 15.982-29.2 136.08-56.74-75.652 7.78 90.4-49.154-24.68 22.19 49.643-67.16-13.433 57.817 70.668-55.48-10.514 35.634 26.608c29.894.77 62.017-2.565 90.597 4.35 18.697 4.522 36.167 14.302 48.255 32.74.414.632.82 1.274 1.22 1.923.402-.65.806-1.29 1.22-1.922 12.088-18.44 29.558-28.22 48.254-32.742 27.64-6.685 58.596-3.782 87.643-4.28l35.25-26.676-42.05 8.178 41.468-80.596-59.507 19.852 19.092-77.352-57.234 59.867 6.055-109.607-46.232 97.31-39.715-140.164zM92.236 281.787 50.27 311.02l207.343 72.68 207.337-73.03-40.99-28.88c-42.595 7.18-92.04-5.54-126.02 10.345l-.116.05-.013.008c-5.226 2.37-9.962 5.418-14.255 9.382-7.564 6.774-13.817 16.048-18.36 28.694l-7.777 13.763-7.158-12.67c-5.434-15.833-13.453-26.5-23.324-33.637-.157-.114-.316-.22-.473-.332a57.992 57.992 0 0 0-1.912-1.302c-33.565-21.772-86.63-6.6-132.314-14.3zm-64.26 41.3L21.81 340.73l190.67 66.674v17.817h91.55v-18.687h-.055L492.15 340.73l-6.168-17.642-205.658 71.918 4.03 11.527h-54.75l4.03-11.527-205.657-71.918z',   // 进阶秘籍 - 启蒙
      \u8FDB\u9636: 'M320.938 13.28c-16.646 34.584-38.466 60.157-63.094 60.157-24.522 0-47.035-25.275-63.656-59.593.366 39.358-9.71 90.884-30.938 105.125-21.228 14.24-49.64-12.002-78.844-32.126 17.455 34.04 42.095 67.5 29.78 92.28-12.21 24.576-59.172 35.96-92.874 35.626 29.338 19.29 78.842 45.803 78.844 74.188.002 28.384-49.504 53.71-78.844 73 33.702-.333 80.663 11.612 92.876 36.187 12.227 24.61-9.03 56.31-33.75 85.563 44.826-15.413 65.142-5.735 85.374 10.812h31.75c-42.74-35.413-72.062-107.828-72.062-191.563-.002-118.62 58.92-214.906 131.406-214.906 72.488 0 131.406 96.29 131.406 214.907 0 83.74-29.317 156.153-72.062 191.563h27.313c19.847-14.62 39.796-25.65 89.687-9.28-26.233-30.264-42.2-62.484-29.97-87.095 12.257-24.665 56.658-36.612 90.533-36.188-29.4-19.297-75.344-44.584-75.344-73 0-28.415 45.943-54.89 75.342-74.187-33.874.424-78.273-10.962-90.53-35.625-12.315-24.78 9.982-58.24 27.437-92.28-29.202 20.12-57.583 46.385-78.845 32.124-21.262-14.263-31.382-66.13-30.938-105.69zm-68.97 93.75c-19.56 2.543-37.343 25.564-37.343 55.407 0 16.447 5.67 30.986 14 41.032l10.156 12.218-15.593 2.937c-10.815 2.035-18.743 7.737-25.53 17.063-6.79 9.325-11.984 22.344-15.626 37.343-6.585 27.128-8.078 60.24-8.31 89.47h36.093l.656 8.656 9.124 122.563h76.187l8.095-122.5.563-8.72h34.375c-.026-29.592-.44-63.166-6.407-90.5-3.295-15.095-8.287-28.096-15.156-37.313-6.87-9.216-15.133-14.897-27.28-16.78l-15.94-2.47 10.064-12.593c7.97-9.996 13.375-24.36 13.375-40.406-.002-31.817-19.884-55.313-41.44-55.313-2.54 0-3.96-.103-4.03-.094h-.03z',   // 领域光环 - 光环
      \u5FC5\u6740: 'M163.5 17.75c-125.028 2.135-223.03 231.994-9.188 461.625-197.34-240.608 9.41-548.496 174.157-289.03C287.353 66.332 222.42 16.744 163.5 17.75zm201.78 4.656c197.34 240.608-9.41 548.528-174.155 289.063C319.482 698.622 679.9 360.254 365.28 22.405zm-98.31 155.75c-42.422 0-76.814 34.392-76.814 76.813 0 42.42 34.392 76.81 76.813 76.81 42.42 0 76.81-34.39 76.81-76.81 0-42.422-34.39-76.814-76.81-76.814z',   // 预言/魔法 - 专注宝珠
      \u5965\u4E49: 'M57.78 23.135c-1.517 29.085-2.193 55.608-2.266 80.316 6.56-2.716 13.703-4.333 21.228-4.333 31.245 0 56.883 25.64 56.883 56.887 0 31.246-25.777 56.3-56.883 56.3-6.068 0-11.95-1.003-17.488-2.77C71.906 332.82 108.064 376.35 147.668 401.9c20.677 13.34 42.986 21.7 64.268 33.245 17.444 9.463 34.177 21.525 47.42 40.127 13.23-18.597 29.925-30.658 47.324-40.122 21.226-11.545 43.46-19.904 64.064-33.242 39.46-25.543 75.488-69.07 88.135-192.324-5.32 1.708-10.974 2.723-16.907 2.723-31.107 0-56.88-25.058-56.88-56.3 0-31.244 25.634-56.888 56.88-56.888 7.63 0 14.745 1.697 21.23 4.508-.07-24.757-.745-51.334-2.265-80.49-59.488 13-130.78 19.266-201.5 19.888h-.163c-70.718-.62-142.008-6.888-201.496-19.888zm304.124 39.32-27.117 93.18-17.945-5.22 11.504-39.532-85.116 63.646-11.19-14.97 129.864-97.105zm-205.394 1.01 81.732 59.512-11 15.107-34.338-25.004 34.79 103.514-17.714 5.955-53.47-159.085zm140.486 99.652 129.383 97.95-98.25-.48.09-18.69 42.15.208-84.653-64.087 11.28-14.9zm-122.357 37.71 10.83 15.228-36.206 25.754 104.898-.17.03 18.69-163.577.262 84.024-59.766zm117.79 21 17.806 5.675-49.39 155.008-31.248-96.46 17.777-5.76 13.324 41.124 31.73-99.586z',   // 核心力量 - 魔法盾
      \u89C9\u9192\u4E00: 'm173.625 15.72 16.156 53.81-94.374-48.905L158.47 98.25 45.187 117.406l113.28 19.625-59.718 75.19 65.03-33.407-1.78 58.843 19.844-37.344v-64.218l.75-1.75 31.906-74.75-40.875-43.875zm146.25 0L282.97 55.343l33.342 79.03.75 1.75v69.723l15.5 29.187-1.625-54.436 65.532 34.062-63.064-77.625 113.28-19.624-113.28-19.156 63.063-77.625-92.44 47.906 15.845-52.81zm-70.595 7.84-49.186 114.5v153.5l34.936 34.94c2.916-65.435 7.976-128.936 15.25-187.72 7.606 61.433 12.744 128.775 15.532 198l32.625-32.624V138.062l-49.156-114.5zM33.126 206.845l37.344 94.062 193.905 193.938h30.813c-66.34-68.503-128.483-139.002-180.625-205.875 74.705 58.246 155.104 130.333 231.312 205.874h31.063L126.813 244.688l-93.688-37.844zm444.844 0-93.626 37.812L268.75 360.25l18.156 18.125c36.278-32.102 72.315-62.265 107.125-89.406-27.302 35.015-57.36 71.02-89.31 107.217L325.06 416.5l115.532-115.53 37.375-94.126zM186.06 442.938l-51.906 51.906h28.594a3170.977 3170.977 0 0 1 38.094-37.125l-14.78-14.783zm39.375 39.406c-3.995 4.173-8.003 8.34-12.03 12.5h24.53l-12.5-12.5z',   // 觉醒洞察 - 全力一击
      \u89C9\u9192\u4E8C: 'M420.402 19.873c37.886 49.484 19.76 88.205-39.797 90.787 15.374-23.54 18.565-50.758-1.503-72.215 15.56 37.318-14.397 62.848-50.137 67.096-4.39-.934-8.887-1.99-13.508-3.19-60.132-15.624-114.527 22.936-137.37 78.923-.43-34.33 9.72-68.377 29.83-102.152-50.37 35.038-75.926 89.323-72.616 166.003l-59.41-65.365L89.55 374.43l164.6 119.595L392.703 389.54l52.584-196.853-93.224 72.415c-23.56-25.652-13.02-55.2 33.736-50.293-38.077-22.19-64.97-2.473-75.952 24.356-5.608-27.825 18.206-63.122 50.218-58.686 76.728 10.638 151.882-107.834 60.336-160.607zM119.838 272.05l94.777 73.214-103.095-21.22 29.263-3.05-20.945-48.943zm255.48 12.237-10.623 25.262 27.8-.28-12.095 23.437-96.25 14.438 91.168-62.858zM204.305 360.13l42.256 62.552 11.247-44.094 17.84 32.598 56.574-48.54-7.23 24.368 51.71-21.274-54.485 61.82 9.654-29.966-76.21 71.62-47.574-55.136 3.176 27.483-74.627-77.593 61.166 29.998 6.505-33.834z',   // 深渊凝视 - 火花精灵
      \u89C9\u9192\u4E09: 'M115.063 21.97v9.343c0 101.953 38.158 189.648 96.343 222.093v6.094c-58.186 32.445-96.344 120.14-96.344 222.094v9.344H401.81v-9.344c0-102.552-38.804-190.274-97.53-222.188V253.5c58.722-31.917 97.53-119.64 97.53-222.188V21.97H115.06zM134 40.655h248.875c-2.477 96.445-42.742 175.523-91.938 198.906l-5.343 2.532v28.751l5.344 2.53c49.193 23.383 89.456 102.438 91.937 198.876H134c2.456-95.898 42.125-175.078 90.875-198.938l5.25-2.562v-28.594l-5.25-2.562c-48.748-23.86-88.42-103.04-90.875-198.938zm213.656 86.125c-57.607 27.81-124.526 27.84-177.562 4.095C184.748 181.78 213.91 218.012 248.22 224a12.178 12.178 0 0 0-2.47 7.344c0 6.76 5.488 12.25 12.25 12.25s12.25-5.49 12.25-12.25c0-2.72-.907-5.218-2.406-7.25 35.426-5.88 65.488-44.07 79.812-97.313zM258 258.626c-6.762 0-12.25 5.488-12.25 12.25s5.488 12.25 12.25 12.25 12.25-5.488 12.25-12.25-5.488-12.25-12.25-12.25zm0 39.28c-6.762 0-12.25 5.49-12.25 12.25 0 6.763 5.488 12.25 12.25 12.25s12.25-5.487 12.25-12.25c0-6.76-5.488-12.25-12.25-12.25zm0 39.533c-6.762 0-12.25 5.488-12.25 12.25 0 6.76 5.488 12.25 12.25 12.25s12.25-5.49 12.25-12.25c0-6.762-5.488-12.25-12.25-12.25zm.125 39.906c-23.21.28-46.19 25.77-75.813 75.656h153c-30.523-51.003-53.977-75.936-77.187-75.656z'    // 终焉 - 时间之沙
    },

    // ========== 职业特殊 ==========
    \u804C\u4E1A\u7279\u6B8A: 'M259.738 20.38c-40.36-.244-81.305 9.895-118.744 31.51C28.566 116.8-10.03 260.837 54.88 373.265c64.91 112.427 208.947 151.024 321.376 86.113 77.686-44.852 120.106-127.485 117.498-211.363-3.575 65.865-35.942 128.62-91.082 169.41a217.975 217.975 0 0 1-35.762 25.767C263.228 503.053 130.926 467.6 71.066 363.92 11.206 260.238 46.66 127.936 150.34 68.076 185.98 47.5 225 38.183 263.3 39.03c73.12 1.62 143.6 40.28 182.883 108.32.648 1.122 1.277 2.25 1.9 3.38a20.217 20.217 0 0 1 1.258 6.997c0 11.29-9.152 20.44-20.442 20.44-6.85 0-12.894-3.38-16.6-8.556a172.05 172.05 0 0 0-2.355-4.276c-.014-.035-.03-.068-.045-.104l-.01.004c-.15-.263-.293-.53-.445-.793-31.91-55.27-89.762-86.377-149.363-86.835-1.923-.014-3.848.002-5.773.05-28.007.718-56.228 8.227-82.162 23.2-82.99 47.914-111.498 154.31-63.584 237.3 2.93 5.072 6.08 9.936 9.426 14.597L95.65 365.648l9.344 16.184 24.848-14.348c53.686 59.734 143.727 75.99 216.017 34.254 51.455-29.707 81.957-81.898 86.294-137.05-12.315 44.767-41.423 85.652-83.564 113.128a157.831 157.831 0 0 1-12.076 7.737C273.02 422.21 194.6 408.96 146.41 357.92l45.278-26.143 19.99 34.625 16.185-9.343-16.707-28.937c24.072-21.104 54.165-23.015 62.973-5.96 93.825-32.597 231.378-110.21 190.755-180.57l-.4.173a200.266 200.266 0 0 0-2.118-3.764c-42.597-73.78-119.27-115.764-198.724-117.565-1.3-.03-2.603-.048-3.905-.056zm.283 75.823c53.167.368 104.69 28.135 133.238 77.582.19.33.37.66.556.99-48.784 49.337-134.526 98.727-200.175 123.002l-15.1-26.148-16.183 9.343 19.987 34.62-48.08 27.76a157.102 157.102 0 0 1-9.518-14.544c-42.864-74.244-17.5-168.905 56.744-211.77 23.2-13.394 48.396-20.127 73.38-20.786 1.72-.045 3.436-.063 5.15-.05z'   // 旋转之剑
  };

  // ==================== 顶部背景配置 ====================
  // 顶部壁纸的基址、默认图、兜底图统一从这里走，后面都只复用取图函数。
  const STATUSBAR_BACKGROUND_BASE_URL = 'https://dnf.rown.dpdns.org/background/';
  const STATUSBAR_DEFAULT_BACKGROUND_FILE = '\u5B88\u62A4\u8005.webp';

  const getStatusBarBackgroundUrl = (fileName = STATUSBAR_DEFAULT_BACKGROUND_FILE) => {
    return STATUSBAR_BACKGROUND_BASE_URL + encodeURIComponent(fileName);
  };

  // ==================== 职业背景图片映射 ====================
  // 根据职业显示不同的顶部壁纸背景
  const CLASS_BACKGROUND_MAP = {
    // 基础职业映射
    '\u9B3C\u5251\u58EB(\u7537)': '\u9B3C\u5251.webp',
    '\u9B3C\u5251\u58EB(\u5973)': '\u5973\u9B3C\u5251.webp',
    '\u683C\u6597\u5BB6(\u7537)': '\u7537\u683C\u6597.webp',
    '\u683C\u6597\u5BB6(\u5973)': '\u5973\u683C\u6597.webp',
    '\u795E\u67AA\u624B(\u7537)': '\u795E\u67AA\u624B.webp',
    '\u795E\u67AA\u624B(\u5973)': '\u5973\u795E\u67AA\u624B.webp',
    '\u9B54\u6CD5\u5E08(\u7537)': '\u7537\u6CD5.webp',
    '\u9B54\u6CD5\u5E08(\u5973)': '\u5973\u6CD5.webp',
    '\u5723\u804C\u8005(\u7537)': '\u7537\u5723\u804C\u8005.webp',
    '\u5723\u804C\u8005(\u5973)': '\u5973\u5723\u804C\u8005.webp',
    '\u9B54\u67AA\u58EB': '\u9B54\u67AA.webp',
    '\u67AA\u5251\u58EB': '\u67AA\u5251\u58EB.webp',
    '\u9ED1\u6697\u6B66\u58EB': '\u9ED1\u6697\u6B66\u58EB.webp',
    '\u6697\u591C\u4F7F\u8005': '\u6697\u591C\u4F7F\u8005.webp',
    '\u5B88\u62A4\u8005': '\u5B88\u62A4\u8005.webp',
    '\u5F13\u7BAD\u624B': '\u5F13\u7BAD\u624B.webp',
    // 进阶职业 -> 基础职业背景映射
    // 鬼剑士(男) 进阶
    '\u5251\u9B42': '\u9B3C\u5251.webp',
    '\u9B3C\u6CE3': '\u9B3C\u5251.webp',
    '\u72C2\u6218\u58EB': '\u9B3C\u5251.webp',
    '\u963F\u4FEE\u7F57': '\u9B3C\u5251.webp',
    '\u5251\u5F71': '\u9B3C\u5251.webp',
    // 鬼剑士(女) 进阶
    '\u9A6D\u5251\u58EB': '\u5973\u9B3C\u5251.webp',
    '\u6697\u5E1D': '\u5973\u9B3C\u5251.webp',
    '\u5951\u9B54\u8005': '\u5973\u9B3C\u5251.webp',
    '\u6D41\u6D6A\u6B66\u58EB': '\u5973\u9B3C\u5251.webp',
    '\u5203\u5F71': '\u5973\u9B3C\u5251.webp',
    // 格斗家(男) 进阶
    '\u6C14\u529F\u5E08(\u7537)': '\u7537\u683C\u6597.webp',
    '\u6563\u6253(\u7537)': '\u7537\u683C\u6597.webp',
    '\u8857\u9738(\u7537)': '\u7537\u683C\u6597.webp',
    '\u67D4\u9053\u5BB6(\u7537)': '\u7537\u683C\u6597.webp',
    '\u7537\u8857\u9738': '\u7537\u683C\u6597.webp',
    // 格斗家(女) 进阶
    '\u6C14\u529F\u5E08': '\u5973\u683C\u6597.webp',
    '\u6563\u6253': '\u5973\u683C\u6597.webp',
    '\u8857\u9738': '\u5973\u683C\u6597.webp',
    '\u67D4\u9053\u5BB6': '\u5973\u683C\u6597.webp',
    '\u6C14\u529F\u5E08(\u5973)': '\u5973\u683C\u6597.webp',
    '\u6563\u6253(\u5973)': '\u5973\u683C\u6597.webp',
    '\u8857\u9738(\u5973)': '\u5973\u683C\u6597.webp',
    '\u67D4\u9053\u5BB6(\u5973)': '\u5973\u683C\u6597.webp',
    // 神枪手(男) 进阶
    '\u6F2B\u6E38\u67AA\u624B(\u7537)': '\u795E\u67AA\u624B.webp',
    '\u67AA\u70AE\u5E08(\u7537)': '\u795E\u67AA\u624B.webp',
    '\u673A\u68B0\u5E08(\u7537)': '\u795E\u67AA\u624B.webp',
    '\u5F39\u836F\u4E13\u5BB6(\u7537)': '\u795E\u67AA\u624B.webp',
    '\u5408\u91D1\u6218\u58EB': '\u795E\u67AA\u624B.webp',
    // 神枪手(女) 进阶
    '\u6F2B\u6E38\u67AA\u624B': '\u5973\u795E\u67AA\u624B.webp',
    '\u67AA\u70AE\u5E08': '\u5973\u795E\u67AA\u624B.webp',
    '\u673A\u68B0\u5E08': '\u5973\u795E\u67AA\u624B.webp',
    '\u5F39\u836F\u4E13\u5BB6': '\u5973\u795E\u67AA\u624B.webp',
    '\u6F2B\u6E38\u67AA\u624B(\u5973)': '\u5973\u795E\u67AA\u624B.webp',
    '\u67AA\u70AE\u5E08(\u5973)': '\u5973\u795E\u67AA\u624B.webp',
    '\u673A\u68B0\u5E08(\u5973)': '\u5973\u795E\u67AA\u624B.webp',
    '\u5F39\u836F\u4E13\u5BB6(\u5973)': '\u5973\u795E\u67AA\u624B.webp',
    // 魔法师(男) 进阶
    '\u5143\u7D20\u7206\u7834\u5E08': '\u7537\u6CD5.webp',
    '\u51B0\u7ED3\u5E08(\u7537)': '\u7537\u6CD5.webp',
    '\u8840\u6CD5\u5E08': '\u7537\u6CD5.webp',
    '\u9010\u98CE\u8005': '\u7537\u6CD5.webp',
    '\u6B21\u5143\u884C\u8005': '\u7537\u6CD5.webp',
    // 魔法师(女) 进阶
    '\u5143\u7D20\u5E08': '\u5973\u6CD5.webp',
    '\u53EC\u5524\u5E08': '\u5973\u6CD5.webp',
    '\u6218\u6597\u6CD5\u5E08': '\u5973\u6CD5.webp',
    '\u9B54\u9053\u5B66\u8005': '\u5973\u6CD5.webp',
    '\u5C0F\u9B54\u5973': '\u5973\u6CD5.webp',
    '\u51B0\u7ED3\u5E08': '\u5973\u6CD5.webp',
    '\u51B0\u7ED3\u5E08(\u5973)': '\u5973\u6CD5.webp',
    // 圣职者(男) 进阶
    '\u5723\u9A91\u58EB(\u7537)': '\u7537\u5723\u804C\u8005.webp',
    '\u84DD\u62F3\u5723\u4F7F': '\u7537\u5723\u804C\u8005.webp',
    '\u9A71\u9B54\u5E08': '\u7537\u5723\u804C\u8005.webp',
    '\u590D\u4EC7\u8005': '\u7537\u5723\u804C\u8005.webp',
    // 圣职者(女) 进阶
    '\u5723\u9A91\u58EB': '\u5973\u5723\u804C\u8005.webp',
    '\u5F02\u7AEF\u5BA1\u5224\u8005': '\u5973\u5723\u804C\u8005.webp',
    '\u5DEB\u5973': '\u5973\u5723\u804C\u8005.webp',
    '\u8BF1\u9B54\u8005': '\u5973\u5723\u804C\u8005.webp',
    '\u5723\u9A91\u58EB(\u5973)': '\u5973\u5723\u804C\u8005.webp',
    // 魔枪士 进阶
    '\u5F81\u6218\u8005': '\u9B54\u67AA.webp',
    '\u51B3\u6218\u8005': '\u9B54\u67AA.webp',
    '\u72E9\u730E\u8005': '\u9B54\u67AA.webp',
    '\u6697\u67AA\u58EB': '\u9B54\u67AA.webp',
    // 枪剑士 进阶
    '\u7279\u5DE5': '\u67AA\u5251\u58EB.webp',
    '\u6218\u7EBF\u4F63\u5175': '\u67AA\u5251\u58EB.webp',
    '\u6697\u5203': '\u67AA\u5251\u58EB.webp',
    '\u6E90\u80FD\u4E13\u5BB6': '\u67AA\u5251\u58EB.webp',
    // 黑暗武士 进阶
    '\u9ED1\u6697\u6B66\u58EB': '\u9ED1\u6697\u6B66\u58EB.webp',
    // 暗夜使者 进阶
    '\u523A\u5BA2': '\u6697\u591C\u4F7F\u8005.webp',
    '\u6B7B\u7075\u672F\u58EB': '\u6697\u591C\u4F7F\u8005.webp',
    '\u5FCD\u8005': '\u6697\u591C\u4F7F\u8005.webp',
    '\u5F71\u821E\u8005': '\u6697\u591C\u4F7F\u8005.webp',
    // 守护者 进阶
    '\u7CBE\u7075\u9A91\u58EB': '\u5B88\u62A4\u8005.webp',
    '\u6DF7\u6C8C\u9B54\u7075': '\u5B88\u62A4\u8005.webp',
    '\u5E15\u62C9\u4E01': '\u5B88\u62A4\u8005.webp',
    '\u9F99\u9A91\u58EB': '\u5B88\u62A4\u8005.webp',
    // 弓箭手 进阶
    '\u7F2A\u65AF': '\u5F13\u7BAD\u624B.webp',
    '\u65C5\u4EBA': '\u5F13\u7BAD\u624B.webp',
    '\u730E\u4EBA': '\u5F13\u7BAD\u624B.webp',
    '\u5996\u62A4\u4F7F': '\u5F13\u7BAD\u624B.webp'
  };
  const DEFAULT_CLASS_BACKGROUND = STATUSBAR_DEFAULT_BACKGROUND_FILE;

  // 缓存当前职业，避免重复更新背景
  let _cachedClassName = null;

  /**
   * 根据职业名称获取背景图片URL
   * @param {string} className - 职业名称
   * @returns {string} - 背景图片完整URL
   */
  const getClassBackgroundUrl = (className) => {
    const sourceClassName = resolveStatusBarSourceText(className);
    const bgFile = CLASS_BACKGROUND_MAP[className] || CLASS_BACKGROUND_MAP[sourceClassName] || DEFAULT_CLASS_BACKGROUND;
    return getStatusBarBackgroundUrl(bgFile);
  };


  /**
   * SkillIcons - 技能 SVG 图标生成器
   * 使用方式: SkillIcons.icon('主动', '基础') 或 SkillIcons.icon('召唤', '进阶', 'extra-class')
   */
  const SkillIcons = {
    /**
     * 生成技能 SVG 图标 HTML
     * @param {string} type - 技能类型 ('主动', '召唤', '特殊', '职业特殊')
     * @param {string} tier - 技能阶位 ('基础'-'奥义', '觉醒一'-'觉醒三')
     * @param {string} extraClass - 额外的 CSS 类名
     * @returns {string} - SVG HTML 字符串
     */
    icon: function (type, tier, extraClass = '') {
      // 规范化类型
      let mainType = '\u4E3B\u52A8';
      if (type === '\u53EC\u5524') mainType = '\u53EC\u5524';
      else if (type === '\u7279\u6B8A' || type === '\u88AB\u52A8' || type === '\u8F85\u52A9') mainType = '\u7279\u6B8A';
      else if (type === '\u804C\u4E1A\u7279\u6B8A') mainType = '\u804C\u4E1A\u7279\u6B8A';

      // 获取路径数据
      let pathData = '';
      if (mainType === '\u804C\u4E1A\u7279\u6B8A') {
        pathData = SKILL_SVG_PATHS['\u804C\u4E1A\u7279\u6B8A'] || '';
      } else {
        const tierKey = tier || '\u57FA\u7840';
        pathData = SKILL_SVG_PATHS[mainType]?.[tierKey] || '';
      }

      const isEmpty = !pathData;
      const classes = ['skill-icon-svg', extraClass].filter(Boolean).join(' ');
      const opacity = isEmpty ? '0.3' : '1';

      // 如果路径为空，使用默认占位符
      const finalPath = pathData || DEFAULT_SVG_PATH;

      return `<svg class="${classes}" viewBox="0 0 512 512" xmlns="http://www.w3.org/2000/svg" aria-hidden="true" style="opacity:${opacity}"><path fill="currentColor" d="${finalPath}"/></svg>`;
    },

    /**
     * 检查技能图标是否已配置 SVG 路径
     * @param {string} type - 技能类型
     * @param {string} tier - 技能阶位
     * @returns {boolean}
     */
    hasIcon: function (type, tier) {
      if (type === '\u804C\u4E1A\u7279\u6B8A') {
        return !!SKILL_SVG_PATHS['\u804C\u4E1A\u7279\u6B8A'];
      }
      let mainType = '\u4E3B\u52A8';
      if (type === '\u53EC\u5524') mainType = '\u53EC\u5524';
      else if (type === '\u7279\u6B8A' || type === '\u88AB\u52A8' || type === '\u8F85\u52A9') mainType = '\u7279\u6B8A';
      return !!SKILL_SVG_PATHS[mainType]?.[tier || '\u57FA\u7840'];
    },

    /**
     * 获取所有未配置的技能图标列表 (用于调试)
     * @returns {string[]}
     */
    getMissingIcons: function () {
      const missing = [];
      ['\u4E3B\u52A8', '\u53EC\u5524', '\u7279\u6B8A'].forEach(type => {
        ['\u57FA\u7840', '\u8F6C\u804C', '\u8FDB\u9636', '\u5FC5\u6740', '\u5965\u4E49', '\u89C9\u9192\u4E00', '\u89C9\u9192\u4E8C', '\u89C9\u9192\u4E09'].forEach(tier => {
          if (!SKILL_SVG_PATHS[type]?.[tier]) {
            missing.push(`${type}-${tier}`);
          }
        });
      });
      if (!SKILL_SVG_PATHS['\u804C\u4E1A\u7279\u6B8A']) {
        missing.push('\u804C\u4E1A\u7279\u6B8A');
      }
      return missing;
    }
  };

  // ==================== 技能阶位配置 ====================
  const SKILL_TIER_CONFIG_BY_MODE = {
    classic: {
      // 升级所需等级规则：
      // 下一等级所需角色等级增量 = 升级所需等级基数 + 升级所需等级成长 * (当前技能等级 - 1)
      \u57FA\u7840: { \u4E60\u5F97\u7B49\u7EA7: 1, \u7B49\u7EA7\u4E0A\u9650: 15, SP\u6D88\u8017: 10, \u51B7\u5374: 0, \u5347\u7EA7\u6240\u9700\u7B49\u7EA7\u57FA\u6570: 1, \u5347\u7EA7\u6240\u9700\u7B49\u7EA7\u6210\u957F: 0, \u4F24\u5BB3: { \u57FA\u7840: 150, \u6210\u957F: 15 }, \u53EC\u5524: { \u57FA\u7840: 150, \u6210\u957F: 15 } },
      \u8F6C\u804C: { \u4E60\u5F97\u7B49\u7EA7: 10, \u7B49\u7EA7\u4E0A\u9650: 15, SP\u6D88\u8017: 20, \u51B7\u5374: 0, \u5347\u7EA7\u6240\u9700\u7B49\u7EA7\u57FA\u6570: 1, \u5347\u7EA7\u6240\u9700\u7B49\u7EA7\u6210\u957F: 0, \u4F24\u5BB3: { \u57FA\u7840: 210, \u6210\u957F: 35 }, \u53EC\u5524: { \u57FA\u7840: 189, \u6210\u957F: 31.5 } },
      \u8FDB\u9636: { \u4E60\u5F97\u7B49\u7EA7: 20, \u7B49\u7EA7\u4E0A\u9650: 10, SP\u6D88\u8017: 30, \u51B7\u5374: 1, \u5347\u7EA7\u6240\u9700\u7B49\u7EA7\u57FA\u6570: 2, \u5347\u7EA7\u6240\u9700\u7B49\u7EA7\u6210\u957F: 0, \u4F24\u5BB3: { \u57FA\u7840: 420, \u6210\u957F: 70 }, \u53EC\u5524: { \u57FA\u7840: 336, \u6210\u957F: 56 } },
      \u5FC5\u6740: { \u4E60\u5F97\u7B49\u7EA7: 30, \u7B49\u7EA7\u4E0A\u9650: 7, SP\u6D88\u8017: 50, \u51B7\u5374: 2, \u5347\u7EA7\u6240\u9700\u7B49\u7EA7\u57FA\u6570: 4, \u5347\u7EA7\u6240\u9700\u7B49\u7EA7\u6210\u957F: 1, \u4F24\u5BB3: { \u57FA\u7840: 980, \u6210\u957F: 90 }, \u53EC\u5524: { \u57FA\u7840: 588, \u6210\u957F: 54 } },
      \u5965\u4E49: { \u4E60\u5F97\u7B49\u7EA7: 40, \u7B49\u7EA7\u4E0A\u9650: 5, SP\u6D88\u8017: 80, \u51B7\u5374: 3, \u5347\u7EA7\u6240\u9700\u7B49\u7EA7\u57FA\u6570: 4, \u5347\u7EA7\u6240\u9700\u7B49\u7EA7\u6210\u957F: 1, \u4F24\u5BB3: { \u57FA\u7840: 1680, \u6210\u957F: 140 }, \u53EC\u5524: { \u57FA\u7840: 840, \u6210\u957F: 70 } },
      \u89C9\u9192\u4E00: { \u4E60\u5F97\u7B49\u7EA7: 50, \u7B49\u7EA7\u4E0A\u9650: 3, SP\u6D88\u8017: 0, \u51B7\u5374: 3, \u5347\u7EA7\u6240\u9700\u7B49\u7EA7\u57FA\u6570: 12, \u5347\u7EA7\u6240\u9700\u7B49\u7EA7\u6210\u957F: 3, \u4F24\u5BB3: { \u57FA\u7840: 3150, \u6210\u957F: 350 } },
      \u89C9\u9192\u4E8C: { \u4E60\u5F97\u7B49\u7EA7: 85, \u7B49\u7EA7\u4E0A\u9650: 2, SP\u6D88\u8017: 0, \u51B7\u5374: 4, \u5347\u7EA7\u6240\u9700\u7B49\u7EA7\u57FA\u6570: 15, \u5347\u7EA7\u6240\u9700\u7B49\u7EA7\u6210\u957F: 0, \u4F24\u5BB3: { \u57FA\u7840: 4200, \u6210\u957F: 700 } },
      \u89C9\u9192\u4E09: { \u4E60\u5F97\u7B49\u7EA7: 100, \u7B49\u7EA7\u4E0A\u9650: 1, SP\u6D88\u8017: 0, \u51B7\u5374: 5, \u5347\u7EA7\u6240\u9700\u7B49\u7EA7\u57FA\u6570: 99, \u5347\u7EA7\u6240\u9700\u7B49\u7EA7\u6210\u957F: 0, \u4F24\u5BB3: { \u57FA\u7840: 5600, \u6210\u957F: 0 } }
    },
    new: {
      \u57FA\u7840: { \u4E60\u5F97\u7B49\u7EA7: 1, \u7B49\u7EA7\u4E0A\u9650: 15, SP\u6D88\u8017: 10, \u51B7\u5374: 1, \u5347\u7EA7\u6240\u9700\u7B49\u7EA7\u57FA\u6570: 1, \u5347\u7EA7\u6240\u9700\u7B49\u7EA7\u6210\u957F: 0, \u4F24\u5BB3: { \u57FA\u7840: 130, \u6210\u957F: 5 } },
      \u8F6C\u804C: { \u4E60\u5F97\u7B49\u7EA7: 10, \u7B49\u7EA7\u4E0A\u9650: 15, SP\u6D88\u8017: 20, \u51B7\u5374: 1, \u5347\u7EA7\u6240\u9700\u7B49\u7EA7\u57FA\u6570: 1, \u5347\u7EA7\u6240\u9700\u7B49\u7EA7\u6210\u957F: 0, \u4F24\u5BB3: { \u57FA\u7840: 150, \u6210\u957F: 5 } },
      \u8FDB\u9636: { \u4E60\u5F97\u7B49\u7EA7: 20, \u7B49\u7EA7\u4E0A\u9650: 10, SP\u6D88\u8017: 30, \u51B7\u5374: 1, \u5347\u7EA7\u6240\u9700\u7B49\u7EA7\u57FA\u6570: 2, \u5347\u7EA7\u6240\u9700\u7B49\u7EA7\u6210\u957F: 0, \u4F24\u5BB3: { \u57FA\u7840: 200, \u6210\u957F: 10 } },
      \u5FC5\u6740: { \u4E60\u5F97\u7B49\u7EA7: 30, \u7B49\u7EA7\u4E0A\u9650: 7, SP\u6D88\u8017: 50, \u51B7\u5374: 2, \u5347\u7EA7\u6240\u9700\u7B49\u7EA7\u57FA\u6570: 4, \u5347\u7EA7\u6240\u9700\u7B49\u7EA7\u6210\u957F: 1, \u4F24\u5BB3: { \u57FA\u7840: 300, \u6210\u957F: 20 } },
      \u5965\u4E49: { \u4E60\u5F97\u7B49\u7EA7: 40, \u7B49\u7EA7\u4E0A\u9650: 5, SP\u6D88\u8017: 80, \u51B7\u5374: 3, \u5347\u7EA7\u6240\u9700\u7B49\u7EA7\u57FA\u6570: 4, \u5347\u7EA7\u6240\u9700\u7B49\u7EA7\u6210\u957F: 1, \u4F24\u5BB3: { \u57FA\u7840: 400, \u6210\u957F: 25 } },
      \u89C9\u9192\u4E00: { \u4E60\u5F97\u7B49\u7EA7: 50, \u7B49\u7EA7\u4E0A\u9650: 3, SP\u6D88\u8017: 0, \u51B7\u5374: 3, \u5347\u7EA7\u6240\u9700\u7B49\u7EA7\u57FA\u6570: 12, \u5347\u7EA7\u6240\u9700\u7B49\u7EA7\u6210\u957F: 3, \u4F24\u5BB3: { \u57FA\u7840: 500, \u6210\u957F: 50 } },
      \u89C9\u9192\u4E8C: { \u4E60\u5F97\u7B49\u7EA7: 85, \u7B49\u7EA7\u4E0A\u9650: 2, SP\u6D88\u8017: 0, \u51B7\u5374: 4, \u5347\u7EA7\u6240\u9700\u7B49\u7EA7\u57FA\u6570: 15, \u5347\u7EA7\u6240\u9700\u7B49\u7EA7\u6210\u957F: 0, \u4F24\u5BB3: { \u57FA\u7840: 650, \u6210\u957F: 50 } },
      \u89C9\u9192\u4E09: { \u4E60\u5F97\u7B49\u7EA7: 100, \u7B49\u7EA7\u4E0A\u9650: 1, SP\u6D88\u8017: 0, \u51B7\u5374: 5, \u5347\u7EA7\u6240\u9700\u7B49\u7EA7\u57FA\u6570: 99, \u5347\u7EA7\u6240\u9700\u7B49\u7EA7\u6210\u957F: 0, \u4F24\u5BB3: { \u57FA\u7840: 800, \u6210\u957F: 0 } }
    }
  };
  const TIER_CONFIG = SKILL_TIER_CONFIG_BY_MODE.new;

  // 阶 vị: giữ key nội bộ tiếng Trung, chỉ đổi nhãn hiển thị sang tiếng Việt.
  const TIER_NAME_MAP = {
    '\u57FA\u7840': 'Nền tảng',
    '\u8F6C\u804C': 'Chuyển chức',
    '\u8FDB\u9636': 'Nâng cao',
    '\u5FC5\u6740': 'Tất sát',
    '\u5965\u4E49': 'Áo nghĩa',
    '\u89C9\u9192\u4E00': 'Thức tỉnh một',
    '\u89C9\u9192\u4E8C': 'Thức tỉnh hai',
    '\u89C9\u9192\u4E09': 'Thức tỉnh ba'
  };

  const DAMAGE_VERSION = 5;
  const DEFAULT_SKILL_SYSTEM_MODE = 'classic';
  const DEFAULT_COMBAT_VALUE_MODE = 'new';
  const normalizeSkillSystemMode = (mode) => mode === 'combo' ? 'combo' : DEFAULT_SKILL_SYSTEM_MODE;
  const getSkillSystemMode = (data) => normalizeSkillSystemMode(data?.\u7CFB\u7EDF\u914D\u7F6E?.\u6280\u80FD\u7CFB\u7EDF\u6A21\u5F0F);
  // Cây kỹ năng cố định dùng chế độ số trị chiến đấu mới; đánh dấu cổ điển trong save cũ cũng hiểu theo bản mới.
  const normalizeCombatValueMode = () => 'new';
  const getCombatValueMode = (data) => normalizeCombatValueMode(data?.\u7CFB\u7EDF\u914D\u7F6E?.\u6218\u6597\u6570\u503C\u6A21\u5F0F);
  const isNewCombatValueMode = (data) => getCombatValueMode(data) === 'new';
  // Chế độ khắc nghiệt (Chó Hoang): do trang mở đầu ghi vào /Cấu hình hệ thống/Chế độ khắc nghiệt
  const isHardcoreMode = (data) => {
    const cfg = data?.\u7CFB\u7EDF\u914D\u7F6E || data?.['Cấu hình hệ thống'];
    const flag = typeof cfg?.\u786C\u6838\u6A21\u5F0F === 'boolean' ? cfg.\u786C\u6838\u6A21\u5F0F : cfg?.['Chế độ khắc nghiệt'];
    if (typeof flag === 'boolean') return flag;
    try {
      const chatSd = mvuState?.mvu?.getMvuData?.({ type: 'chat' })?.stat_data;
      const chatCfg = chatSd?.\u7CFB\u7EDF\u914D\u7F6E || chatSd?.['Cấu hình hệ thống'];
      return chatCfg?.\u786C\u6838\u6A21\u5F0F === true || chatCfg?.['Chế độ khắc nghiệt'] === true;
    } catch (error) {
      return false;
    }
  };
  const getSkillTierConfig = (modeOrData = DEFAULT_COMBAT_VALUE_MODE) => {
    const mode = typeof modeOrData === 'string' ? normalizeCombatValueMode(modeOrData) : getCombatValueMode(modeOrData);
    return SKILL_TIER_CONFIG_BY_MODE[mode] || SKILL_TIER_CONFIG_BY_MODE.classic;
  };
  const calcAttackCountByLevel = (level) => {
    const lv = parseInt(level, 10) || 1;
    if (lv >= 50) return 3;
    if (lv >= 20) return 2;
    return 1;
  };
  const calcHpByMode = (\u4EBA\u7269, data, hpBonus = 0, constitutionOverride = null) => {
    const level = Math.max(1, parseInt(\u4EBA\u7269?.\u7B49\u7EA7, 10) || 1);
    const rawCon = constitutionOverride === null ? (parseFloat(\u4EBA\u7269?.\u5C5E\u6027?.\u4F53\u8D28) || 10) : constitutionOverride;
    const con = Math.max(1, Number(rawCon) || 10);
    if (isNewCombatValueMode(data)) {
      // 与开局及辅助计算脚本保持一致：总等级成长计算完成后向下取整。
      const growthTimesTwo = con + Math.max(0, con - 10);
      const levelGrowth = Math.floor(growthTimesTwo * Math.max(0, level - 1) / 2);
      return Math.max(1, con + levelGrowth + hpBonus);
    }
    if ((\u4EBA\u7269?.\u79CD\u65CF || '') === '\u5DE8\u4EBA\u79CD') return Math.max(1, level * con * 3 + hpBonus);
    return Math.max(1, level * con * 2 + hpBonus);
  };
  const getSkillSlotConfig = (data) => {
    const mode = getSkillSystemMode(typeof data === 'string' ? null : data);
    const raceName = typeof data === 'string' ? data : (data?.\u4EBA\u7269?.\u79CD\u65CF || data?.\u79CD\u65CF || '');
    const isElf = raceName === '\u68EE\u7CBE\u79CD';
    return {
      mode,
      isElf,
      main: mode === 'combo' ? 9 : (isElf ? 8 : 7),
      awakening: isElf ? 3 : 2
    };
  };
  const WAREHOUSE_ITEM_PREFIX = '/\u4EBA\u7269/\u80CC\u5305/\u9053\u5177/';
  const WAREHOUSE_EQUIP_PREFIX = '/\u4EBA\u7269/\u88C5\u5907\u5217\u8868/';
  const getBriefDisplayConfig = (data) => _.isPlainObject(data?.\u7CFB\u7EDF\u914D\u7F6E?.\u7B80\u8BE6\u663E\u793A) ? data.\u7CFB\u7EDF\u914D\u7F6E.\u7B80\u8BE6\u663E\u793A : {};
  const getWarehousePathList = (data) => {
    const paths = getBriefDisplayConfig(data)?.\u7B80\u8981\u663E\u793A\u8DEF\u5F84;
    return Array.isArray(paths) ? paths.filter(path => typeof path === 'string' && path.trim()) : [];
  };
  const getWarehousePathSet = (data) => new Set(getWarehousePathList(data));
  const buildWarehouseItemPath = (itemName) => `${WAREHOUSE_ITEM_PREFIX}${itemName}`;
  const buildWarehouseEquipPath = (equipKey) => `${WAREHOUSE_EQUIP_PREFIX}${equipKey}`;
  const isWarehouseItemPath = (path) => typeof path === 'string' && path.startsWith(WAREHOUSE_ITEM_PREFIX);
  const isWarehouseEquipPath = (path) => typeof path === 'string' && path.startsWith(WAREHOUSE_EQUIP_PREFIX);
  const getWarehouseEntries = (data) => {
    const \u9053\u5177 = data?.\u4EBA\u7269?.\u80CC\u5305?.\u9053\u5177 || {};
    const \u88C5\u5907\u5217\u8868 = data?.\u4EBA\u7269?.\u88C5\u5907\u5217\u8868 || {};
    return getWarehousePathList(data).map((path) => {
      if (isWarehouseItemPath(path)) {
        const itemName = path.slice(WAREHOUSE_ITEM_PREFIX.length);
        const itemData = \u9053\u5177[itemName];
        if (!itemData) return null;
        const quantity = Number(itemData.\u6570\u91CF ?? 1);
        if (quantity <= 0) return null;
        return { kind: 'item', key: itemName, name: itemName, item: itemData, path };
      }
      if (isWarehouseEquipPath(path)) {
        const equipKey = path.slice(WAREHOUSE_EQUIP_PREFIX.length);
        const equipData = \u88C5\u5907\u5217\u8868[equipKey];
        if (!equipData) return null;
        return {
          kind: 'equip',
          key: equipKey,
          name: equipData.\u540D\u79F0 || equipKey.replace(/_\d+$/, ''),
          equip: equipData,
          path
        };
      }
      return null;
    }).filter(Boolean);
  };
  const getWarehouseButtonMeta = (view) => view === 'warehouse'
    ? { text: 'Chuyển khỏi kho', confirmText: 'Chuyển mục đã chọn khỏi kho', icon: 'ri-inbox-unarchive-line', title: 'Chuyển khỏi kho' }
    : { text: 'Chuyển vào kho', confirmText: 'Chuyển vào kho', icon: 'ri-inbox-archive-line', title: 'Chuyển vào kho' };
  const formatCompactChineseNumberParts = (value) => {
    const num = Number(value);
    if (!Number.isFinite(num)) {
      return [{ kind: 'number', text: String(value ?? '0') }];
    }

    const absNum = Math.abs(num);
    const trimDecimals = (number, digits) => {
      return Number(number).toFixed(digits).replace(/(\.\d*?)0+$/, '$1').replace(/\.$/, '');
    };
    if (absNum < 1000000) return [{ kind: 'number', text: String(num) }];

    const sign = num < 0 ? '-' : '';
    const parts = [];
    const pushPart = (kind, text) => parts.push({ kind, text: String(text) });
    const pushThousandRemainder = (remainder) => {
      if (remainder <= 0) return;
      pushPart('number', trimDecimals(remainder / 1000, 2));
      pushPart('unit', 'nghìn');
    };

    if (absNum < 100000000) {
      const wan = Math.floor(absNum / 10000);
      const remainder = absNum % 10000;
      pushPart('number', `${sign}${wan}`);
      pushPart('unit', 'vạn');
      pushThousandRemainder(remainder);
      return parts;
    }

    let remaining = absNum;

    const yi = Math.floor(remaining / 100000000);
    remaining %= 100000000;
    pushPart('number', `${sign}${yi}`);
    pushPart('unit', 'ức');

    const wan = Math.floor(remaining / 10000);
    remaining %= 10000;
    if (wan > 0) {
      pushPart('number', wan);
      pushPart('unit', 'vạn');
    }

    pushThousandRemainder(remaining);

    return parts;
  };
  const COMBO_ADVANCED_GROUP_ORDER = ['alpha', 'beta', 'gamma'];
  const COMBO_GROUP_ORDER = [...COMBO_ADVANCED_GROUP_ORDER, 'ultimate'];
  const COMBO_GROUP_LABELS = {
    alpha: 'I',
    beta: 'II',
    gamma: 'III',
    ultimate: 'Chung kết'
  };
  const COMBO_GROUP_SLOT_RULES = {
    alpha: [['\u8FDB\u9636'], ['\u8FDB\u9636'], ['\u5FC5\u6740']],
    beta: [['\u8FDB\u9636'], ['\u8FDB\u9636'], ['\u5FC5\u6740']],
    gamma: [['\u8FDB\u9636'], ['\u8FDB\u9636'], ['\u5FC5\u6740']],
    ultimate: [['\u5965\u4E49'], ['\u5965\u4E49'], ['\u5965\u4E49']]
  };
  const COMBO_BASE_SLOT_RULES = [['\u57FA\u7840'], ['\u57FA\u7840'], ['\u57FA\u7840']];
  const COMBO_CLASS_SLOT_RULES = [['\u8F6C\u804C'], ['\u8F6C\u804C'], ['\u8F6C\u804C']];
  const createFixedSlotArray = (values, size = 3) => {
    return Array.from({ length: size }, (_, index) => (values && values[index]) || '');
  };
  const getComboSkillState = (data) => {
    const state = data?.\u7CFB\u7EDF\u914D\u7F6E?.\u7EC4\u5408\u6280\u80FD\u72B6\u6001 || {};
    return {
      \u5F53\u524D\u9AD8\u7EA7\u7EC4: COMBO_ADVANCED_GROUP_ORDER.includes(state.\u5F53\u524D\u9AD8\u7EA7\u7EC4) ? state.\u5F53\u524D\u9AD8\u7EA7\u7EC4 : 'alpha',
      \u5F53\u524D\u663E\u793A\u69FD: state.\u5F53\u524D\u663E\u793A\u69FD === 'ultimate' ? 'ultimate' : 'advanced',
      custom: state.custom === true
    };
  };
  const getComboDisplayGroupKey = (comboState) => {
    if (comboState?.\u5F53\u524D\u663E\u793A\u69FD === 'ultimate') return 'ultimate';
    return COMBO_ADVANCED_GROUP_ORDER.includes(comboState?.\u5F53\u524D\u9AD8\u7EA7\u7EC4) ? comboState.\u5F53\u524D\u9AD8\u7EA7\u7EC4 : 'alpha';
  };
  const getLearnedSkillNamesByTier = (skillList, tierName) => {
    return Object.entries(skillList || {})
      .filter(([_, skill]) => skill?.\u9636\u4F4D === tierName && (skill?.\u5F53\u524D\u7B49\u7EA7 || 0) > 0)
      .map(([name]) => name);
  };
  const sanitizeComboSlotSkillName = (skillList, skillName, allowedTiers) => {
    if (!skillName) return '';
    const skill = skillList ? skillList[skillName] : null;
    if (!skill || (skill.\u5F53\u524D\u7B49\u7EA7 || 0) <= 0) return '';
    if (Array.isArray(allowedTiers) && allowedTiers.length > 0 && !allowedTiers.includes(skill.\u9636\u4F4D)) return '';
    return skillName;
  };
  const normalizeComboSlotArray = (skillList, rawSlots, slotRules) => {
    return slotRules.map((allowedTiers, index) => sanitizeComboSlotSkillName(skillList, rawSlots ? rawSlots[index] : '', allowedTiers));
  };
  const getDefaultComboEquipState = (data) => {
    const skillList = data?.\u4EBA\u7269?.\u6280\u80FD\u6811?.\u6280\u80FD\u5217\u8868 || {};
    const comboState = getComboSkillState(data);
    const \u57FA\u7840 = getLearnedSkillNamesByTier(skillList, '\u57FA\u7840');
    const \u8F6C\u804C = getLearnedSkillNamesByTier(skillList, '\u8F6C\u804C');
    const \u8FDB\u9636 = getLearnedSkillNamesByTier(skillList, '\u8FDB\u9636');
    const \u5FC5\u6740 = getLearnedSkillNamesByTier(skillList, '\u5FC5\u6740');
    const \u5965\u4E49 = getLearnedSkillNamesByTier(skillList, '\u5965\u4E49');
    return {
      \u5F53\u524D\u9AD8\u7EA7\u7EC4: comboState.\u5F53\u524D\u9AD8\u7EA7\u7EC4,
      \u5F53\u524D\u663E\u793A\u69FD: comboState.\u5F53\u524D\u663E\u793A\u69FD,
      custom: comboState.custom === true,
      \u57FA\u7840\u6280\u80FD\u69FD: createFixedSlotArray(\u57FA\u7840.slice(0, 3)),
      \u8F6C\u804C\u6280\u80FD\u69FD: createFixedSlotArray(\u8F6C\u804C.slice(0, 3)),
      \u9AD8\u7EA7\u6280\u80FD\u7EC4\u914D\u7F6E: {
        alpha: createFixedSlotArray([\u8FDB\u9636[0], \u8FDB\u9636[1], \u5FC5\u6740[0]]),
        beta: createFixedSlotArray([\u8FDB\u9636[1], \u8FDB\u9636[2], \u5FC5\u6740[1]]),
        gamma: createFixedSlotArray([\u8FDB\u9636[2], \u8FDB\u9636[0], \u5FC5\u6740[2]]),
        ultimate: createFixedSlotArray(\u5965\u4E49.slice(0, 3))
      }
    };
  };
  const getComboEquipState = (data, stateOverride = null) => {
    const skillList = data?.\u4EBA\u7269?.\u6280\u80FD\u6811?.\u6280\u80FD\u5217\u8868 || {};
    const rawState = data?.\u7CFB\u7EDF\u914D\u7F6E?.\u7EC4\u5408\u6280\u80FD\u72B6\u6001 || {};
    const mergedState = stateOverride ? {
      ...rawState,
      ...stateOverride,
      \u9AD8\u7EA7\u6280\u80FD\u7EC4\u914D\u7F6E: {
        ...(rawState.\u9AD8\u7EA7\u6280\u80FD\u7EC4\u914D\u7F6E || {}),
        ...((stateOverride && stateOverride.\u9AD8\u7EA7\u6280\u80FD\u7EC4\u914D\u7F6E) || {})
      }
    } : rawState;
    const defaults = getDefaultComboEquipState(data);
    const currentGroup = COMBO_ADVANCED_GROUP_ORDER.includes(mergedState.\u5F53\u524D\u9AD8\u7EA7\u7EC4)
      ? mergedState.\u5F53\u524D\u9AD8\u7EA7\u7EC4
      : defaults.\u5F53\u524D\u9AD8\u7EA7\u7EC4;
    return {
      \u5F53\u524D\u9AD8\u7EA7\u7EC4: currentGroup,
      \u5F53\u524D\u663E\u793A\u69FD: mergedState.\u5F53\u524D\u663E\u793A\u69FD === 'ultimate' ? 'ultimate' : defaults.\u5F53\u524D\u663E\u793A\u69FD,
      custom: mergedState.custom === true,
      \u57FA\u7840\u6280\u80FD\u69FD: normalizeComboSlotArray(skillList, mergedState.\u57FA\u7840\u6280\u80FD\u69FD || defaults.\u57FA\u7840\u6280\u80FD\u69FD, COMBO_BASE_SLOT_RULES),
      \u8F6C\u804C\u6280\u80FD\u69FD: normalizeComboSlotArray(skillList, mergedState.\u8F6C\u804C\u6280\u80FD\u69FD || defaults.\u8F6C\u804C\u6280\u80FD\u69FD, COMBO_CLASS_SLOT_RULES),
      \u9AD8\u7EA7\u6280\u80FD\u7EC4\u914D\u7F6E: {
        alpha: normalizeComboSlotArray(skillList, (mergedState.\u9AD8\u7EA7\u6280\u80FD\u7EC4\u914D\u7F6E && mergedState.\u9AD8\u7EA7\u6280\u80FD\u7EC4\u914D\u7F6E.alpha) || defaults.\u9AD8\u7EA7\u6280\u80FD\u7EC4\u914D\u7F6E.alpha, COMBO_GROUP_SLOT_RULES.alpha),
        beta: normalizeComboSlotArray(skillList, (mergedState.\u9AD8\u7EA7\u6280\u80FD\u7EC4\u914D\u7F6E && mergedState.\u9AD8\u7EA7\u6280\u80FD\u7EC4\u914D\u7F6E.beta) || defaults.\u9AD8\u7EA7\u6280\u80FD\u7EC4\u914D\u7F6E.beta, COMBO_GROUP_SLOT_RULES.beta),
        gamma: normalizeComboSlotArray(skillList, (mergedState.\u9AD8\u7EA7\u6280\u80FD\u7EC4\u914D\u7F6E && mergedState.\u9AD8\u7EA7\u6280\u80FD\u7EC4\u914D\u7F6E.gamma) || defaults.\u9AD8\u7EA7\u6280\u80FD\u7EC4\u914D\u7F6E.gamma, COMBO_GROUP_SLOT_RULES.gamma),
        ultimate: normalizeComboSlotArray(skillList, (mergedState.\u9AD8\u7EA7\u6280\u80FD\u7EC4\u914D\u7F6E && mergedState.\u9AD8\u7EA7\u6280\u80FD\u7EC4\u914D\u7F6E.ultimate) || defaults.\u9AD8\u7EA7\u6280\u80FD\u7EC4\u914D\u7F6E.ultimate, COMBO_GROUP_SLOT_RULES.ultimate)
      }
    };
  };
  const getComboSlotPlan = (data, stateOverride = null) => {
    const skillList = data?.\u4EBA\u7269?.\u6280\u80FD\u6811?.\u6280\u80FD\u5217\u8868 || {};
    const state = getComboEquipState(data, stateOverride);
    const toEntry = (skillName) => skillName ? [skillName, skillList[skillName] || {}] : null;
    const advancedGroups = Object.fromEntries(COMBO_GROUP_ORDER.map(groupKey => [
      groupKey,
      (state.\u9AD8\u7EA7\u6280\u80FD\u7EC4\u914D\u7F6E[groupKey] || []).map(toEntry)
    ]));
    const advancedSlots = advancedGroups[state.\u5F53\u524D\u9AD8\u7EA7\u7EC4] || [];
    const ultimateSlots = advancedGroups.ultimate || [];
    return {
      state,
      baseSlots: [...state.\u57FA\u7840\u6280\u80FD\u69FD.map(toEntry), ...state.\u8F6C\u804C\u6280\u80FD\u69FD.map(toEntry)],
      advancedGroups,
      advancedSlots,
      ultimateSlots,
      displaySlots: state.\u5F53\u524D\u663E\u793A\u69FD === 'ultimate' ? ultimateSlots : advancedSlots
    };
  };
  const getComboSlotMeta = (comboState, section, index, groupKeyOverride = '') => {
    if (section === 'base') {
      return {
        comboSlot: true,
        section: 'base',
        slotIndex: index,
        allowedTiers: COMBO_BASE_SLOT_RULES[index] || [],
        title: `Ô kỹ năng nền tảng ${index + 1}`
      };
    }
    if (section === 'class') {
      return {
        comboSlot: true,
        section: 'class',
        slotIndex: index,
        allowedTiers: COMBO_CLASS_SLOT_RULES[index] || [],
        title: `Ô kỹ năng chuyển nghề ${index + 1}`
      };
    }
    const groupKey = groupKeyOverride || getComboDisplayGroupKey(comboState);
    return {
      comboSlot: true,
      section: 'advanced',
      groupKey,
      slotIndex: index,
      allowedTiers: ((COMBO_GROUP_SLOT_RULES[groupKey] || [])[index]) || [],
      title: `Ô kỹ năng nhóm ${COMBO_GROUP_LABELS[groupKey] || 'cao cấp'} ${index + 1}`
    };
  };
  const parseSlotMeta = (raw) => {
    if (!raw) return null;
    try { return JSON.parse(decodeURIComponent(raw)); } catch (e) { }
    try { return JSON.parse(raw); } catch (e) { return null; }
  };
  const encodeSlotMeta = (meta) => {
    try { return encodeURIComponent(JSON.stringify(meta)); } catch (e) { return ''; }
  };
  const getComboActiveSkillNames = (comboState, groupKey) => {
    const resolvedGroupKey = groupKey || getComboDisplayGroupKey(comboState);
    const result = [];
    const baseSlots = comboState?.\u57FA\u7840\u6280\u80FD\u69FD || [];
    const classSlots = comboState?.\u8F6C\u804C\u6280\u80FD\u69FD || [];
    const advancedSlots = comboState?.\u9AD8\u7EA7\u6280\u80FD\u7EC4\u914D\u7F6E?.[resolvedGroupKey] || [];
    baseSlots.forEach((name) => { if (name) result.push(name); });
    classSlots.forEach((name) => { if (name) result.push(name); });
    advancedSlots.forEach((name) => { if (name) result.push(name); });
    return result;
  };
  const getComboSlotArrayRef = (comboState, slotMeta) => {
    if (!comboState || !slotMeta || !slotMeta.comboSlot) return null;
    if (slotMeta.section === 'base') return comboState.\u57FA\u7840\u6280\u80FD\u69FD;
    if (slotMeta.section === 'class') return comboState.\u8F6C\u804C\u6280\u80FD\u69FD;
    if (slotMeta.section === 'advanced') return comboState.\u9AD8\u7EA7\u6280\u80FD\u7EC4\u914D\u7F6E?.[slotMeta.groupKey] || null;
    return null;
  };
  const buildComboMainSlotRecord = (skillList, currentSlots, skillName, data = null) => {
    if (!skillName) return null;
    const treeSkill = skillList[skillName] || {};
    const currentSlot = currentSlots[skillName] || {};
    const level = currentSlot.\u6280\u80FD\u7B49\u7EA7 || treeSkill.\u5F53\u524D\u7B49\u7EA7 || 1;
    const combatMode = data ? getCombatValueMode(data) : DEFAULT_COMBAT_VALUE_MODE;
    const baseDamage = currentSlot.\u4F24\u5BB3\u500D\u7387 || calcSkillDamage({ ...treeSkill, \u5F53\u524D\u7B49\u7EA7: level }, combatMode);
    return {
      \u540D\u79F0: skillName,
      \u7C7B\u578B: treeSkill.\u7C7B\u578B || currentSlot.\u7C7B\u578B || '\u4E3B\u52A8',
      \u6280\u80FD\u7B49\u7EA7: level,
      \u51B7\u5374\u4E2D: currentSlot.\u51B7\u5374\u4E2D === true || (treeSkill.\u51B7\u5374\u8BA1\u6570 || 0) > 0,
      \u4F24\u5BB3\u500D\u7387: baseDamage,
      \u4F24\u5BB3\u6210\u957F\u503C: currentSlot.\u4F24\u5BB3\u6210\u957F\u503C ?? calcFixedSkillDamageStep(treeSkill, baseDamage, level, DAMAGE_VERSION, combatMode),
      \u4F24\u5BB3\u500D\u7387\u7248\u672C: DAMAGE_VERSION,
      \u9636\u4F4D: treeSkill.\u9636\u4F4D || currentSlot.\u9636\u4F4D || '\u57FA\u7840',
      \u53EC\u5524\u7269\u540D\u79F0: treeSkill.\u53EC\u5524\u7269\u540D\u79F0 || currentSlot.\u53EC\u5524\u7269\u540D\u79F0 || '',
      \u7279\u6B8A\u6548\u679C: getSpecialEffectObj({ ...treeSkill, \u5F53\u524D\u7B49\u7EA7: level }),
      \u63CF\u8FF0: treeSkill.\u63CF\u8FF0 || currentSlot.\u63CF\u8FF0 || ''
    };
  };
  const buildComboMainSlotsFromEntries = (skillList, currentSlots, entries, data = null) => {
    const nextSlots = {};
    (entries || []).forEach((entry) => {
      if (!entry) return;
      const skillName = entry[0];
      const slotRecord = buildComboMainSlotRecord(skillList, currentSlots, skillName, data);
      if (!slotRecord) return;
      nextSlots[skillName] = slotRecord;
    });
    return nextSlots;
  };
  const buildComboActiveMainSlots = (data, stateOverride = null) => {
    const skillList = data?.\u4EBA\u7269?.\u6280\u80FD\u6811?.\u6280\u80FD\u5217\u8868 || {};
    const currentSlots = data?.\u4EBA\u7269?.\u4E3B\u52A8\u6280\u80FD\u69FD || {};
    const plan = getComboSlotPlan(data, stateOverride);
    return buildComboMainSlotsFromEntries(skillList, currentSlots, [...plan.baseSlots, ...plan.displaySlots], data);
  };
  const buildStoredComboBaseClassMainSlots = (data) => {
    const skillList = data?.\u4EBA\u7269?.\u6280\u80FD\u6811?.\u6280\u80FD\u5217\u8868 || {};
    const currentSlots = data?.\u4EBA\u7269?.\u4E3B\u52A8\u6280\u80FD\u69FD || {};
    const rawState = data?.\u7CFB\u7EDF\u914D\u7F6E?.\u7EC4\u5408\u6280\u80FD\u72B6\u6001 || {};
    const storedBaseSlots = normalizeComboSlotArray(
      skillList,
      Array.isArray(rawState.\u57FA\u7840\u6280\u80FD\u69FD) ? rawState.\u57FA\u7840\u6280\u80FD\u69FD : [],
      COMBO_BASE_SLOT_RULES
    );
    const storedClassSlots = normalizeComboSlotArray(
      skillList,
      Array.isArray(rawState.\u8F6C\u804C\u6280\u80FD\u69FD) ? rawState.\u8F6C\u804C\u6280\u80FD\u69FD : [],
      COMBO_CLASS_SLOT_RULES
    );
    const toEntry = (skillName) => skillName ? [skillName, skillList[skillName] || {}] : null;
    return buildComboMainSlotsFromEntries(
      skillList,
      currentSlots,
      [...storedBaseSlots.map(toEntry), ...storedClassSlots.map(toEntry)]
    );
  };
  const saveComboConfigState = async (data, nextState) => {
    const nextActiveSlots = buildComboActiveMainSlots(data, nextState);
    const currentActiveSlots = data?.\u4EBA\u7269?.\u4E3B\u52A8\u6280\u80FD\u69FD || {};
    const currentNames = Object.keys(currentActiveSlots);
    const nextNames = Object.keys(nextActiveSlots);
    const patches = [
      { op: 'add', path: '/\u7CFB\u7EDF\u914D\u7F6E/\u7EC4\u5408\u6280\u80FD\u72B6\u6001/\u5F53\u524D\u9AD8\u7EA7\u7EC4', value: nextState.\u5F53\u524D\u9AD8\u7EA7\u7EC4 },
      { op: 'add', path: '/\u7CFB\u7EDF\u914D\u7F6E/\u7EC4\u5408\u6280\u80FD\u72B6\u6001/\u5F53\u524D\u663E\u793A\u69FD', value: nextState.\u5F53\u524D\u663E\u793A\u69FD === 'ultimate' ? 'ultimate' : 'advanced' },
      { op: 'add', path: '/\u7CFB\u7EDF\u914D\u7F6E/\u7EC4\u5408\u6280\u80FD\u72B6\u6001/custom', value: nextState.custom === true },
      { op: 'add', path: '/\u7CFB\u7EDF\u914D\u7F6E/\u7EC4\u5408\u6280\u80FD\u72B6\u6001/\u57FA\u7840\u6280\u80FD\u69FD', value: nextState.\u57FA\u7840\u6280\u80FD\u69FD },
      { op: 'add', path: '/\u7CFB\u7EDF\u914D\u7F6E/\u7EC4\u5408\u6280\u80FD\u72B6\u6001/\u8F6C\u804C\u6280\u80FD\u69FD', value: nextState.\u8F6C\u804C\u6280\u80FD\u69FD },
      { op: 'add', path: '/\u7CFB\u7EDF\u914D\u7F6E/\u7EC4\u5408\u6280\u80FD\u72B6\u6001/\u9AD8\u7EA7\u6280\u80FD\u7EC4\u914D\u7F6E', value: nextState.\u9AD8\u7EA7\u6280\u80FD\u7EC4\u914D\u7F6E },
      { op: 'add', path: '/\u4EBA\u7269/\u4E3B\u52A8\u6280\u80FD\u69FD', value: nextActiveSlots }
    ];
    currentNames.forEach((skillName) => {
      if (nextNames.includes(skillName)) return;
      patches.push({ op: 'replace', path: `/\u4EBA\u7269/\u6280\u80FD\u6811/\u6280\u80FD\u5217\u8868/${encodeJsonPointerToken(skillName)}/\u662F\u5426\u88C5\u5907`, value: false });
    });
    nextNames.forEach((skillName) => {
      patches.push({ op: 'replace', path: `/\u4EBA\u7269/\u6280\u80FD\u6811/\u6280\u80FD\u5217\u8868/${encodeJsonPointerToken(skillName)}/\u662F\u5426\u88C5\u5907`, value: true });
    });
    return applyMvuPatches(patches);
  };
  const setComboSlotAssignment = async (slotMeta, skillName) => {
    const data = fetchLatestMvuData();
    const nextState = getComboEquipState(data);
    const slotArray = getComboSlotArrayRef(nextState, slotMeta);
    if (!slotArray) return false;
    slotArray[slotMeta.slotIndex] = skillName || '';
    return saveComboConfigState(data, nextState);
  };
  const LEGACY_SUMMON_CONFIG = {
    \u57FA\u7840: { \u57FA\u7840: 110, \u6210\u957F: 10 },
    \u8F6C\u804C: { \u57FA\u7840: 150, \u6210\u957F: 25 },
    \u8FDB\u9636: { \u57FA\u7840: 210, \u6210\u957F: 35 },
    \u5FC5\u6740: { \u57FA\u7840: 350, \u6210\u957F: 30 },
    \u5965\u4E49: { \u57FA\u7840: 420, \u6210\u957F: 45 }
  };

  const getLegacySummonDamageRatioByCooldown = (cooldown = 0) => {
    if (cooldown <= 0) return 1;
    return Math.max(0.5, 0.8 - cooldown * 0.1);
  };

  const SUMMON_DAMAGE_RATIO_BY_TIER = {
    \u57FA\u7840: 1.0,
    \u8F6C\u804C: 1.0,
    \u8FDB\u9636: 0.8,
    \u5FC5\u6740: 0.65,
    \u5965\u4E49: 0.5
  };

  const getSummonDamageRatioByTier = (tierName = '', modeOrData = DEFAULT_COMBAT_VALUE_MODE) => {
    if (normalizeCombatValueMode(typeof modeOrData === 'string' ? modeOrData : getCombatValueMode(modeOrData)) === 'new') {
      return 0.6;
    }
    return SUMMON_DAMAGE_RATIO_BY_TIER[tierName] ?? 0.5;
  };

  const getSkillBaseDamage = (skill, modeOrData = DEFAULT_COMBAT_VALUE_MODE) => {
    const tier = getSkillTierConfig(modeOrData)[skill.\u9636\u4F4D];
    if (!tier) return 0;
    if (skill.\u7C7B\u578B === '\u7279\u6B8A' || skill.\u7C7B\u578B === '\u804C\u4E1A\u7279\u6B8A') return 0;
    const level = skill.\u5F53\u524D\u7B49\u7EA7 || 0;
    if (level === 0) return 0;

    const activeBase = tier.\u4F24\u5BB3.\u57FA\u7840 + tier.\u4F24\u5BB3.\u6210\u957F * (level - 1);
    if (skill.\u7C7B\u578B !== '\u53EC\u5524') {
      return activeBase;
    }

    const ratio = getSummonDamageRatioByTier(skill.\u9636\u4F4D, modeOrData);
    return Math.round(activeBase * ratio);
  };

  const getLegacySummonBaseDamage = (skill) => {
    if (skill.\u7C7B\u578B !== '\u53EC\u5524') {
      return getSkillBaseDamage(skill, DEFAULT_COMBAT_VALUE_MODE);
    }
    const legacy = LEGACY_SUMMON_CONFIG[skill.\u9636\u4F4D];
    const level = skill.\u5F53\u524D\u7B49\u7EA7 || 0;
    if (!legacy || level === 0) return 0;
    return legacy.\u57FA\u7840 + legacy.\u6210\u957F * (level - 1);
  };

  const getSummonBaseDamageByVersion = (skill, damageVersion = 0, modeOrData = DEFAULT_COMBAT_VALUE_MODE) => {
    if (skill.\u7C7B\u578B !== '\u53EC\u5524') {
      return getSkillBaseDamage(skill, modeOrData);
    }

    const parsedVersion = Number(damageVersion || 0);
    if (parsedVersion >= 2) {
      const tier = getSkillTierConfig(modeOrData)[skill.\u9636\u4F4D];
      if (!tier) return 0;
      const level = skill.\u5F53\u524D\u7B49\u7EA7 || 0;
      if (level === 0) return 0;
      const activeBase = tier.\u4F24\u5BB3.\u57FA\u7840 + tier.\u4F24\u5BB3.\u6210\u957F * (level - 1);
      const ratio = normalizeCombatValueMode(typeof modeOrData === 'string' ? modeOrData : getCombatValueMode(modeOrData)) === 'new'
        ? 0.6
        : getLegacySummonDamageRatioByCooldown(tier.\u51B7\u5374 || 0);
      return Math.round(activeBase * ratio);
    }

    return getLegacySummonBaseDamage(skill);
  };

  /**
   * 根据技能数据计算伤害倍率（向下浮动0~10%，凑整到10的倍数）
   */
  const calcSkillDamage = (skill, modeOrData = DEFAULT_COMBAT_VALUE_MODE) => {
    const base = getSkillBaseDamage(skill, modeOrData);
    if (base <= 0) return 0;
    // 向下浮动 0~10%，凑整到10的倍数
    const floatRatio = 1 - Math.random() * 0.10;
    return Math.round(base * floatRatio / 10) * 10;
  };

  const getSkillBaseDamageByVersion = (skill, level, damageVersion = DAMAGE_VERSION, modeOrData = DEFAULT_COMBAT_VALUE_MODE) => {
    const normalizedLevel = Math.max(1, Math.floor(Number(level) || 1));
    if (skill.\u7C7B\u578B === '\u53EC\u5524') {
      return getSummonBaseDamageByVersion({ ...skill, \u5F53\u524D\u7B49\u7EA7: normalizedLevel }, damageVersion, modeOrData);
    }
    return calcSkillDamageBase({ ...skill, \u5F53\u524D\u7B49\u7EA7: normalizedLevel }, modeOrData);
  };

  /**
   * 计算技能后续升级时使用的固定成长值
   * 规则：首次装备产生随机浮动后，后续每级只按固定成长值增减，不再按整段比例重算
   */
  const calcFixedSkillDamageStep = (skill, currentDmg, currentLevel, damageVersion = DAMAGE_VERSION, modeOrData = DEFAULT_COMBAT_VALUE_MODE) => {
    if (!skill || skill.\u7C7B\u578B === '\u7279\u6B8A' || skill.\u7C7B\u578B === '\u804C\u4E1A\u7279\u6B8A') return 0;

    const normalizedLevel = Math.max(1, Math.floor(Number(currentLevel) || 1));
    const currentBase = getSkillBaseDamageByVersion(skill, normalizedLevel, damageVersion, modeOrData);
    const nextBase = getSkillBaseDamageByVersion(skill, normalizedLevel + 1, damageVersion, modeOrData);
    const rawGrowth = Math.max(0, nextBase - currentBase);
    if (rawGrowth <= 0 || !Number.isFinite(currentDmg) || currentDmg <= 0 || currentBase <= 0) {
      return 0;
    }

    const floatRatio = currentDmg / currentBase;
    const fixedStep = Math.floor((rawGrowth * floatRatio) / 10) * 10;
    return Math.max(10, fixedStep);
  };

  /**
   * 获取特殊技能当前等级效果文本
   */
  const getSkillCurrentLevel = (skill) => {
    const lv = Number(skill?.\u5F53\u524D\u7B49\u7EA7 ?? skill?.\u6280\u80FD\u7B49\u7EA7 ?? 0);
    if (!Number.isFinite(lv)) return 0;
    return Math.max(0, Math.floor(lv));
  };

  const resolveSpecialEffectEntry = (specialEffect, currentLevel) => {
    if (!specialEffect) return null;
    const lv = Math.max(1, Math.floor(Number(currentLevel) || 1));

    // 职业特殊技能：特殊效果是字符串
    if (typeof specialEffect === 'string') {
      const text = specialEffect.trim();
      if (!text) return null;
      return { key: String(lv), value: text };
    }

    if (typeof specialEffect !== 'object' || Array.isArray(specialEffect)) return null;

    // 精确匹配优先
    const exactKey = String(lv);
    if (typeof specialEffect[exactKey] === 'string' && specialEffect[exactKey].trim()) {
      return { key: exactKey, value: specialEffect[exactKey] };
    }

    // 向下匹配最近等级（不超过当前等级）
    const numericKeys = Object.keys(specialEffect)
      .map(k => parseInt(k, 10))
      .filter(k => Number.isFinite(k))
      .sort((a, b) => a - b);

    if (numericKeys.length > 0) {
      const lowerOrEqual = numericKeys.filter(k => k <= lv);
      if (lowerOrEqual.length > 0) {
        const nearest = String(lowerOrEqual[lowerOrEqual.length - 1]);
        const val = specialEffect[nearest];
        if (typeof val === 'string' && val.trim()) {
          return { key: nearest, value: val };
        }
      }

      // 当前等级低于最小配置等级时，兜底最小等级
      const smallest = String(numericKeys[0]);
      const smallestVal = specialEffect[smallest];
      if (typeof smallestVal === 'string' && smallestVal.trim()) {
        return { key: smallest, value: smallestVal };
      }
    }

    // 兼容 { "无": "..." } 这类配置
    if (typeof specialEffect['\u65E0'] === 'string' && specialEffect['\u65E0'].trim()) {
      return { key: '\u65E0', value: specialEffect['\u65E0'] };
    }

    return null;
  };

  const getSpecialEffect = (skill) => {
    const currentLevel = getSkillCurrentLevel(skill);
    if (currentLevel === 0) return null;
    const resolved = resolveSpecialEffectEntry(skill?.\u7279\u6B8A\u6548\u679C, currentLevel);
    return resolved?.value || null;
  };

  /**
   * 获取特殊技能当前等级效果对象（写入技能槽用）
   * 职业特殊技能：返回字符串
   * 普通特殊技能：返回 { "当前等级": "效果文本" } 对象
   */
  const getSpecialEffectObj = (skill) => {
    const currentLevel = getSkillCurrentLevel(skill);
    if (currentLevel === 0) return { '1': '\u65E0' };

    // 统一写入对象格式，避免出现 null/字符串导致下游变量结构不稳定
    if (typeof skill?.\u7279\u6B8A\u6548\u679C === 'string') {
      const text = String(skill.\u7279\u6B8A\u6548\u679C || '').trim();
      return { '1': text || '\u65E0' };
    }

    const resolved = resolveSpecialEffectEntry(skill?.\u7279\u6B8A\u6548\u679C, currentLevel);
    if (!resolved) return { '1': '\u65E0' };
    const resolvedKey = String(resolved.key || '').trim();
    const resolvedVal = String(resolved.value || '').trim() || '\u65E0';
    if (!/^\d+$/.test(resolvedKey)) return { '1': resolvedVal };
    return { [resolvedKey]: resolvedVal };
  };

  /**
   * 检查技能是否已解锁（根据角色等级）
   */
  const isSkillUnlocked = (skill, charLevel) => {
    const tier = TIER_CONFIG[skill.\u9636\u4F4D];
    if (!tier) return false;
    return charLevel >= tier.\u4E60\u5F97\u7B49\u7EA7;
  };

  /**
   * 获取阶位的升级门槛参数
   */
  const getTierLevelGateParams = (tier) => {
    const rawBase = Number.isFinite(tier?.\u5347\u7EA7\u6240\u9700\u7B49\u7EA7\u57FA\u6570) ? tier.\u5347\u7EA7\u6240\u9700\u7B49\u7EA7\u57FA\u6570 : 1;
    const rawGrowth = Number.isFinite(tier?.\u5347\u7EA7\u6240\u9700\u7B49\u7EA7\u6210\u957F) ? tier.\u5347\u7EA7\u6240\u9700\u7B49\u7EA7\u6210\u957F : 0;
    return {
      base: Math.max(1, Math.floor(rawBase)),
      growth: Math.max(0, Math.floor(rawGrowth))
    };
  };

  /**
   * 计算技能达到目标等级所需的角色等级
   * @param {object} skill - 技能数据（至少含阶位）
   * @param {number} targetLevel - 目标技能等级（>=1）
   */
  const getRequiredCharLevelForSkillLevel = (skill, targetLevel) => {
    const tier = TIER_CONFIG[skill.\u9636\u4F4D];
    if (!tier) return 1;

    const unlockLevel = tier.\u4E60\u5F97\u7B49\u7EA7 || 1;
    const tierMaxLevel = tier.\u7B49\u7EA7\u4E0A\u9650 || 1;
    const clampedTarget = Math.max(1, Math.min(tierMaxLevel, Math.floor(targetLevel || 1)));
    if (clampedTarget <= 1) return unlockLevel;

    const { base, growth } = getTierLevelGateParams(tier);
    let required = unlockLevel;
    for (let n = 1; n < clampedTarget; n++) {
      required += base + growth * (n - 1);
    }
    return required;
  };

  /**
   * 计算技能下一级所需的角色等级，无法继续升级时返回 null
   */
  const getNextRequiredCharLevelForSkill = (skill, currentLevel) => {
    const tier = TIER_CONFIG[skill.\u9636\u4F4D];
    if (!tier) return null;
    const tierMaxLevel = tier.\u7B49\u7EA7\u4E0A\u9650 || 1;
    const nextLevel = (currentLevel || 0) + 1;
    if (nextLevel > tierMaxLevel) return null;
    return getRequiredCharLevelForSkillLevel(skill, nextLevel);
  };

  /**
   * 计算技能当前可达到的最大等级（受角色等级限制）
   * 规则：解锁后按“升级所需等级基数/成长”逐级提高门槛
   */
  const getSkillMaxLevelByCharLevel = (skill, charLevel) => {
    const tier = TIER_CONFIG[skill.\u9636\u4F4D];
    if (!tier) return 1;

    const unlockLevel = tier.\u4E60\u5F97\u7B49\u7EA7 || 1;
    const tierMaxLevel = tier.\u7B49\u7EA7\u4E0A\u9650 || 1;

    if (charLevel < unlockLevel) return 0;

    let maxLevel = 1;
    for (let target = 2; target <= tierMaxLevel; target++) {
      const required = getRequiredCharLevelForSkillLevel(skill, target);
      if (charLevel >= required) maxLevel = target;
      else break;
    }
    return maxLevel;
  };

  const normalizeSkillPointState = (skillTree) => {
    if (!skillTree || typeof skillTree !== 'object') return { totalSP: 0, usedSP: 0 };
    const rawTotal = Number(skillTree.\u603BSP);
    const rawUsed = Number(skillTree.\u5DF2\u4F7F\u7528SP);
    const totalSP = Number.isFinite(rawTotal) ? Math.max(0, Math.floor(rawTotal)) : 0;
    const usedSP = Number.isFinite(rawUsed) ? Math.max(0, Math.floor(rawUsed)) : 0;
    skillTree.\u603BSP = totalSP;
    skillTree.\u5DF2\u4F7F\u7528SP = usedSP;
    return { totalSP, usedSP };
  };
  let skillMutationInFlight = false;
  let attributeMutationInFlight = false;

  /**
   * 学习/升级技能
   */
  const upgradeSkill = (skillName, skillTree, charLevel) => {
    normalizeSkillPointState(skillTree);
    const skill = skillTree?.\u6280\u80FD\u5217\u8868?.[skillName];
    if (!skill) return { success: false, msg: 'Kỹ năng không tồn tại' };

    const tier = TIER_CONFIG[skill.\u9636\u4F4D];
    if (!tier) return { success: false, msg: 'Cấu hình cấp bậc sai' };

    // 检查是否解锁
    if (!isSkillUnlocked(skill, charLevel)) {
      return { success: false, msg: `Cần nhân vật đạt cấp ${tier.\u4E60\u5F97\u7B49\u7EA7} mới có thể học` };
    }

    // 职业特殊技能自动满级
    if (skill.\u7C7B\u578B === '\u804C\u4E1A\u7279\u6B8A') {
      if (skill.\u5F53\u524D\u7B49\u7EA7 >= 1) return { success: false, msg: 'Kỹ năng đặc biệt nghề đã đạt cấp tối đa' };
      skill.\u5F53\u524D\u7B49\u7EA7 = 1;
      return { success: true, costSP: 0 };
    }

    // 检查等级上限（受角色等级限制）
    const currentMaxLevel = getSkillMaxLevelByCharLevel(skill, charLevel);
    if ((skill.\u5F53\u524D\u7B49\u7EA7 || 0) >= currentMaxLevel) {
      const tierMaxLevel = tier.\u7B49\u7EA7\u4E0A\u9650;
      if (currentMaxLevel < tierMaxLevel) {
        const nextRequiredLevel = getNextRequiredCharLevelForSkill(skill, skill.\u5F53\u524D\u7B49\u7EA7 || 0);
        if (nextRequiredLevel != null) {
          return { success: false, msg: `Cần nhân vật đạt cấp ${nextRequiredLevel} mới có thể tiếp tục nâng` };
        }
        return { success: false, msg: `Cần nhân vật lên cấp mới có thể tiếp tục nâng` };
      }
      return { success: false, msg: 'Đã đạt giới hạn cấp' };
    }

    // 检查SP
    const spCost = tier.SP\u6D88\u8017;
    const availableSP = Math.max(0, skillTree.\u603BSP - skillTree.\u5DF2\u4F7F\u7528SP);
    if (availableSP < spCost) {
      return { success: false, msg: `Không đủ SP (cần ${spCost}, còn ${availableSP})` };
    }

    // 升级
    skill.\u5F53\u524D\u7B49\u7EA7 = (skill.\u5F53\u524D\u7B49\u7EA7 || 0) + 1;
    skillTree.\u5DF2\u4F7F\u7528SP += spCost;

    return { success: true, costSP: spCost };
  };

  /**
   * 降低技能等级（返还SP）
   */
  const downgradeSkill = (skillName, skillTree) => {
    normalizeSkillPointState(skillTree);
    const skill = skillTree?.\u6280\u80FD\u5217\u8868?.[skillName];
    if (!skill) return { success: false, msg: 'Kỹ năng không tồn tại' };

    // 职业特殊技能不能降级
    if (skill.\u7C7B\u578B === '\u804C\u4E1A\u7279\u6B8A') {
      return { success: false, msg: 'Kỹ năng đặc biệt nghề không thể hạ cấp' };
    }

    const currentLevel = skill.\u5F53\u524D\u7B49\u7EA7 || 0;
    if (currentLevel <= 1) {
      return { success: false, msg: 'Đã là cấp thấp nhất' };
    }

    const tier = TIER_CONFIG[skill.\u9636\u4F4D];
    const spRefund = tier?.SP\u6D88\u8017 || 0;

    // 降级
    skill.\u5F53\u524D\u7B49\u7EA7 = currentLevel - 1;
    skillTree.\u5DF2\u4F7F\u7528SP = Math.max(0, skillTree.\u5DF2\u4F7F\u7528SP - spRefund);

    return { success: true, refundSP: spRefund };
  };

  /**
   * 技能升到满级（受角色等级限制）
   */
  const maxSkill = (skillName, skillTree, charLevel) => {
    normalizeSkillPointState(skillTree);
    const skill = skillTree?.\u6280\u80FD\u5217\u8868?.[skillName];
    if (!skill) return { success: false, msg: 'Kỹ năng không tồn tại' };

    const tier = TIER_CONFIG[skill.\u9636\u4F4D];
    if (!tier) return { success: false, msg: 'Cấu hình cấp bậc sai' };

    // 检查是否解锁
    if (!isSkillUnlocked(skill, charLevel)) {
      return { success: false, msg: `Cần nhân vật đạt cấp ${tier.\u4E60\u5F97\u7B49\u7EA7}` };
    }

    // 职业特殊技能
    if (skill.\u7C7B\u578B === '\u804C\u4E1A\u7279\u6B8A') {
      if (skill.\u5F53\u524D\u7B49\u7EA7 >= 1) return { success: false, msg: 'Đã đạt cấp tối đa' };
      skill.\u5F53\u524D\u7B49\u7EA7 = 1;
      return { success: true, costSP: 0 };
    }

    // 当前角色等级限制的最大等级
    const currentMaxLevel = getSkillMaxLevelByCharLevel(skill, charLevel);
    const currentLevel = skill.\u5F53\u524D\u7B49\u7EA7 || 0;

    if (currentLevel >= currentMaxLevel) {
      const tierMaxLevel = tier.\u7B49\u7EA7\u4E0A\u9650;
      if (currentMaxLevel < tierMaxLevel) {
        const nextRequiredLevel = getNextRequiredCharLevelForSkill(skill, currentLevel);
        if (nextRequiredLevel != null) {
          return { success: false, msg: `Cần nhân vật đạt cấp ${nextRequiredLevel} mới có thể tiếp tục nâng` };
        }
        return { success: false, msg: 'Cần nhân vật lên cấp mới có thể tiếp tục nâng' };
      }
      return { success: false, msg: 'Đã đạt cấp tối đa' };
    }

    const levelsToUp = currentMaxLevel - currentLevel;
    const spCost = tier.SP\u6D88\u8017 * levelsToUp;
    const availableSP = Math.max(0, skillTree.\u603BSP - skillTree.\u5DF2\u4F7F\u7528SP);

    if (availableSP < spCost) {
      // SP不够满级，升到能升的最高级
      const affordableLevels = Math.floor(availableSP / tier.SP\u6D88\u8017);
      if (affordableLevels <= 0) {
        return { success: false, msg: 'Không đủ SP' };
      }
      skill.\u5F53\u524D\u7B49\u7EA7 = currentLevel + affordableLevels;
      skillTree.\u5DF2\u4F7F\u7528SP += tier.SP\u6D88\u8017 * affordableLevels;
      return { success: true, costSP: tier.SP\u6D88\u8017 * affordableLevels };
    }

    skill.\u5F53\u524D\u7B49\u7EA7 = currentMaxLevel;
    skillTree.\u5DF2\u4F7F\u7528SP += spCost;

    return { success: true, costSP: spCost };
  };

  /**
   * 重置技能到1级（返还SP）
   */
  const resetSkillToMin = (skillName, skillTree) => {
    normalizeSkillPointState(skillTree);
    const skill = skillTree?.\u6280\u80FD\u5217\u8868?.[skillName];
    if (!skill) return { success: false, msg: 'Kỹ năng không tồn tại' };

    // 职业特殊技能不能重置
    if (skill.\u7C7B\u578B === '\u804C\u4E1A\u7279\u6B8A') {
      return { success: false, msg: 'Kỹ năng đặc biệt nghề không thể đặt lại' };
    }

    const currentLevel = skill.\u5F53\u524D\u7B49\u7EA7 || 0;
    if (currentLevel <= 1) {
      return { success: false, msg: 'Đã là cấp thấp nhất' };
    }

    const tier = TIER_CONFIG[skill.\u9636\u4F4D];
    const levelsToRefund = currentLevel - 1;
    const spRefund = (tier?.SP\u6D88\u8017 || 0) * levelsToRefund;

    // 重置到1级
    skill.\u5F53\u524D\u7B49\u7EA7 = 1;
    skillTree.\u5DF2\u4F7F\u7528SP = Math.max(0, skillTree.\u5DF2\u4F7F\u7528SP - spRefund);

    return { success: true, refundSP: spRefund };
  };

  /**
   * 装备技能到技能槽
   */
  const equipSkillToSlot = (skillName, skillTree, \u4EBA\u7269) => {
    const skill = skillTree.\u6280\u80FD\u5217\u8868[skillName];
    if (!skill) return { success: false, msg: 'Kỹ năng không tồn tại' };
    if ((skill.\u5F53\u524D\u7B49\u7EA7 || 0) === 0) return { success: false, msg: 'Kỹ năng chưa học' };

    const skillTier = normalizeSkillTierKey(skill.\u9636\u4F4D) || '\u57FA\u7840';
    const tier = TIER_CONFIG[skillTier];
    const isAwakening = skillTier.includes('\u89C9\u9192');
    const slotKey = isAwakening ? '\u89C9\u9192\u6280\u80FD\u69FD' : '\u4E3B\u52A8\u6280\u80FD\u69FD';
    const latestDataForAuto = fetchLatestMvuData();
    const slotConfig = getSkillSlotConfig(latestDataForAuto);
    const autoCombatMode = getCombatValueMode(latestDataForAuto);
    const maxSlots = isAwakening ? slotConfig.awakening : slotConfig.main;

    // 检查是否已装备
    if (\u4EBA\u7269[slotKey][skillName]) {
      return { success: false, msg: 'Kỹ năng đã trang bị' };
    }

    // 检查槽位数量
    const currentCount = Object.keys(\u4EBA\u7269[slotKey]).length;
    if (currentCount >= maxSlots) {
      return { success: false, msg: `${isAwakening ? 'Ô thức tỉnh' : 'Ô chủ động'} đã đầy` };
    }

    // 构建装备槽数据
    // 计算装备技能等级加成
    const currentData = fetchLatestMvuData();
    const \u88C5\u5907\u5217\u8868 = currentData?.\u4EBA\u7269?.\u88C5\u5907\u5217\u8868 || {};
    const equipBonuses = collectAllEquipBonuses(\u88C5\u5907\u5217\u8868);
    const tierBonus = equipBonuses[skillTier] || 0;
    const effectiveLevel = isAwakening ? Math.min(skill.\u5F53\u524D\u7B49\u7EA7 + tierBonus, 3) : skill.\u5F53\u524D\u7B49\u7EA7 + tierBonus;
    const combatMode = getCombatValueMode(currentData);
    const initialDamage = calcSkillDamage({ ...skill, \u5F53\u524D\u7B49\u7EA7: effectiveLevel }, combatMode);
    const equippedData = {
      \u540D\u79F0: skill.\u540D\u79F0,
      \u7C7B\u578B: skill.\u7C7B\u578B || '\u4E3B\u52A8',
      \u6280\u80FD\u7B49\u7EA7: effectiveLevel,
      \u51B7\u5374\u4E2D: false,
      \u4F24\u5BB3\u500D\u7387: initialDamage,
      \u4F24\u5BB3\u6210\u957F\u503C: calcFixedSkillDamageStep(skill, initialDamage, effectiveLevel, DAMAGE_VERSION, combatMode),
      \u4F24\u5BB3\u500D\u7387\u7248\u672C: DAMAGE_VERSION,
      \u9636\u4F4D: skillTier,
      \u53EC\u5524\u7269\u540D\u79F0: skill.\u53EC\u5524\u7269\u540D\u79F0 || '',
      \u7279\u6B8A\u6548\u679C: getSpecialEffectObj({ ...skill, \u5F53\u524D\u7B49\u7EA7: effectiveLevel }),
      \u63CF\u8FF0: skill.\u63CF\u8FF0 || ''
    };

    // 装备
    \u4EBA\u7269[slotKey][skillName] = equippedData;
    skill.\u662F\u5426\u88C5\u5907 = true;

    return { success: true };
  };

  /**
   * 根据技能阶位和等级计算理论基础伤害（不含浮动）
   */
  const calcSkillDamageBase = (skill, modeOrData = DEFAULT_COMBAT_VALUE_MODE) => {
    return getSkillBaseDamage(skill, modeOrData);
  };

  const resolveSkillSlotDamageState = (skill, slotData, newLevel, data, options = {}) => {
    const currentMode = getCombatValueMode(data);
    const legacySlotMode = slotData?.\u4F24\u5BB3\u500D\u7387\u6A21\u5F0F ? normalizeCombatValueMode(slotData.\u4F24\u5BB3\u500D\u7387\u6A21\u5F0F) : null;
    const previousMode = options.previousCombatValueMode
      ? normalizeCombatValueMode(options.previousCombatValueMode)
      : (legacySlotMode || currentMode);
    const modeChanged = previousMode !== currentMode;
    if (!skill || skill.\u7C7B\u578B === '\u7279\u6B8A' || skill.\u7C7B\u578B === '\u804C\u4E1A\u7279\u6B8A') {
      return {
        \u4F24\u5BB3\u500D\u7387: 0,
        \u4F24\u5BB3\u6210\u957F\u503C: 0,
        \u4F24\u5BB3\u500D\u7387\u7248\u672C: DAMAGE_VERSION
      };
    }
    const oldLevel = slotData.\u6280\u80FD\u7B49\u7EA7 || 1;
    const currentDmg = Number(slotData.\u4F24\u5BB3\u500D\u7387 || 0);
    const rawDamageVersion = Number(slotData.\u4F24\u5BB3\u500D\u7387\u7248\u672C);
    const storedDamageVersion = Number.isFinite(rawDamageVersion) ? rawDamageVersion : 0;

    if (currentDmg > 0 && (storedDamageVersion !== DAMAGE_VERSION || modeChanged)) {
      const oldBase = getSkillBaseDamageByVersion(skill, oldLevel, storedDamageVersion || DAMAGE_VERSION, previousMode);
      const floatRatio = oldBase > 0 ? currentDmg / oldBase : 0.95;
      const newBase = getSkillBaseDamageByVersion(skill, newLevel, DAMAGE_VERSION, currentMode);
      const newDmg = Math.max(0, Math.round(newBase * floatRatio / 10) * 10);
      return {
        \u4F24\u5BB3\u500D\u7387: newDmg,
        \u4F24\u5BB3\u6210\u957F\u503C: calcFixedSkillDamageStep(skill, newDmg, newLevel, DAMAGE_VERSION, currentMode),
        \u4F24\u5BB3\u500D\u7387\u7248\u672C: DAMAGE_VERSION
      };
    }

    let damageStep = Number(slotData.\u4F24\u5BB3\u6210\u957F\u503C);
    if (!Number.isFinite(damageStep) || damageStep < 0) {
      damageStep = calcFixedSkillDamageStep(skill, currentDmg, oldLevel, DAMAGE_VERSION, currentMode);
    }
    const levelDiff = newLevel - oldLevel;
    const nextDamage = currentDmg > 0
      ? (levelDiff === 0 ? currentDmg : Math.max(0, currentDmg + damageStep * levelDiff))
      : calcSkillDamage({ ...skill, \u5F53\u524D\u7B49\u7EA7: newLevel }, currentMode);
    return {
      \u4F24\u5BB3\u500D\u7387: nextDamage,
      \u4F24\u5BB3\u6210\u957F\u503C: currentDmg > 0 ? damageStep : calcFixedSkillDamageStep(skill, nextDamage, newLevel, DAMAGE_VERSION, currentMode),
      \u4F24\u5BB3\u500D\u7387\u7248\u672C: DAMAGE_VERSION
    };
  };

  /**
   * 同步技能槽数据（等级变化后更新伤害倍率和特殊效果）
   * 规则：首次装备确定随机浮动后，后续每级只按固定成长值增减
   */
  const syncSkillSlots = (skillTree, \u4EBA\u7269, data = null, options = {}) => {
    if (!skillTree?.\u6280\u80FD\u5217\u8868) return;
    // 计算当前装备的技能等级加成
    const \u88C5\u5907\u5217\u8868 = \u4EBA\u7269?.\u88C5\u5907\u5217\u8868 || {};
    const equipBonuses = collectAllEquipBonuses(\u88C5\u5907\u5217\u8868);

    const slots = [\u4EBA\u7269?.\u4E3B\u52A8\u6280\u80FD\u69FD, \u4EBA\u7269?.\u89C9\u9192\u6280\u80FD\u69FD];
    for (const slot of slots) {
      if (!slot) continue;
      for (const [name, slotData] of Object.entries(slot)) {
        const skill = skillTree.\u6280\u80FD\u5217\u8868[name];
        if (!skill) continue;
        const baseLevel = skill.\u5F53\u524D\u7B49\u7EA7 || 0;
        if (baseLevel === 0) continue;
        // 计算装备加成后的实际等级（觉醒技能上限3）
        const tier = normalizeSkillTierKey(skill.\u9636\u4F4D) || '\u57FA\u7840';
        const equipBonus = equipBonuses[tier] || 0;
        const isAwakening = tier.includes('\u89C9\u9192');
        const newLevel = isAwakening ? Math.min(baseLevel + equipBonus, 3) : baseLevel + equipBonus;
        const damageState = resolveSkillSlotDamageState(skill, slotData, newLevel, data || { \u4EBA\u7269 }, options);
        slotData.\u6280\u80FD\u7B49\u7EA7 = newLevel;
        slotData.\u4F24\u5BB3\u500D\u7387 = damageState.\u4F24\u5BB3\u500D\u7387;
        slotData.\u4F24\u5BB3\u6210\u957F\u503C = damageState.\u4F24\u5BB3\u6210\u957F\u503C;
        slotData.\u4F24\u5BB3\u500D\u7387\u7248\u672C = damageState.\u4F24\u5BB3\u500D\u7387\u7248\u672C;
        if (Object.prototype.hasOwnProperty.call(slotData, '\u4F24\u5BB3\u500D\u7387\u6A21\u5F0F')) delete slotData.\u4F24\u5BB3\u500D\u7387\u6A21\u5F0F;
        slotData.\u7279\u6B8A\u6548\u679C = getSpecialEffectObj({ ...skill, \u5F53\u524D\u7B49\u7EA7: newLevel });
      }
    }
  };

  /**
   * 从技能槽卸下技能
   */
  const unequipSkillFromSlot = (skillName, skillTree, \u4EBA\u7269) => {
    const skill = skillTree.\u6280\u80FD\u5217\u8868[skillName];
    const isAwakening = normalizeSkillTierKey(skill?.\u9636\u4F4D).includes('\u89C9\u9192');
    const slotKey = isAwakening ? '\u89C9\u9192\u6280\u80FD\u69FD' : '\u4E3B\u52A8\u6280\u80FD\u69FD';

    if (!\u4EBA\u7269[slotKey][skillName]) {
      return { success: false, msg: 'Kỹ năng chưa trang bị' };
    }

    delete \u4EBA\u7269[slotKey][skillName];
    if (skill) skill.\u662F\u5426\u88C5\u5907 = false;

    return { success: true };
  };

  /**
   * 重置所有技能到1级，返还SP
   */
  const resetAllSkills = (skillTree, charLevel) => {
    normalizeSkillPointState(skillTree);
    if (!skillTree || !skillTree.\u6280\u80FD\u5217\u8868) {
      return { success: false, msg: 'Không tồn tại dữ liệu cây kỹ năng' };
    }

    let refundedSP = 0;

    Object.values(skillTree.\u6280\u80FD\u5217\u8868).forEach(skill => {
      const tier = TIER_CONFIG[skill.\u9636\u4F4D];
      if (!tier) return;

      const currentLevel = skill.\u5F53\u524D\u7B49\u7EA7 || 0;
      const isUnlocked = charLevel >= tier.\u4E60\u5F97\u7B49\u7EA7;

      // 只处理已学习且等级大于1的技能
      if (currentLevel > 1) {
        // 计算返还的SP（等级-1 乘以 每级SP消耗）
        const levelsToRefund = currentLevel - 1;
        refundedSP += levelsToRefund * tier.SP\u6D88\u8017;
        // 重置到1级
        skill.\u5F53\u524D\u7B49\u7EA7 = 1;
      } else if (currentLevel === 0 && isUnlocked) {
        // 已解锁但未学习的，设为1级
        skill.\u5F53\u524D\u7B49\u7EA7 = 1;
      }
    });

    // 返还SP
    skillTree.\u5DF2\u4F7F\u7528SP = Math.max(0, skillTree.\u5DF2\u4F7F\u7528SP - refundedSP);

    return { success: true, refundedSP };
  };

  /**
   * 更新MVU变量中的技能树和技能槽
   */
  const updateMvuSkillTree = async (skillTree, \u4EBA\u7269, options = {}) => {
    normalizeSkillPointState(skillTree);
    const sanitizeSkillSlotMap = (slots) => Object.fromEntries(
      Object.entries(slots || {}).map(([skillName, slotData]) => {
        if (!slotData || typeof slotData !== 'object') return [skillName, slotData];
        const nextSlot = { ...slotData };
        return [skillName, nextSlot];
      })
    );
    const patches = [
      { op: 'replace', path: '/\u4EBA\u7269/\u6280\u80FD\u6811', value: skillTree }
    ];

    // 更新技能槽（现在在人物直属）
    if (\u4EBA\u7269) {
      patches.push(
        { op: 'replace', path: '/\u4EBA\u7269/\u4E3B\u52A8\u6280\u80FD\u69FD', value: sanitizeSkillSlotMap(\u4EBA\u7269.\u4E3B\u52A8\u6280\u80FD\u69FD) },
        { op: 'replace', path: '/\u4EBA\u7269/\u89C9\u9192\u6280\u80FD\u69FD', value: sanitizeSkillSlotMap(\u4EBA\u7269.\u89C9\u9192\u6280\u80FD\u69FD) },
        { op: 'replace', path: '/\u4EBA\u7269/\u8FDE\u643A\u5965\u4E49\u69FD', value: \u4EBA\u7269.\u8FDE\u643A\u5965\u4E49\u69FD || {} }
      );
    }

    const success = await applyMvuPatches(patches, options);
    if (success) {
      log.info('Cây kỹ năng đã lưu vào MVU');
    } else {
      log.warn('Lưu cây kỹ năng thất bại');
    }
    return success;
  };

  // ==================== 技能树重新生成系统 ====================

  const SKILL_REGEN_PROMPT = `# Quy chuẩn sinh cây kỹ năng RPG

## Quy tắc sinh

### Nhiệm vụ rõ ràng
Hãy sinh một cây kỹ năng hoàn chỉnh theo phong cách DNF cho nghề DNF được chỉ định hoặc nghề tự định nghĩa khác. Nếu là nghề DNF, phải cố gắng bám sát kỹ năng trong game gốc DNF, hạn chế bịa mới. Chỉ xuất JSON.

- Kỹ năng Chủ động/Triệu hồi: mặc định chỉ cần điền Tên và Mô tả; nhưng nếu có cơ chế như trạng thái, khống chế, buff/debuff, xử quyết, số hiệp duy trì, kiểm định bổ sung hoặc sát thương bổ sung thì phải cung cấp Hiệu ứng đặc biệt. Có thể chỉ ghi các cấp mốc, không bắt buộc mỗi cấp đều tăng trưởng.
- Yêu cầu đặc thù: các trận gây sát thương của Quỷ Khấp và kỹ năng tương tự của nghề khác xử lý như kỹ năng Triệu hồi. Các trận chỉ có buff/debuff, không gây sát thương, xử lý như kỹ năng Đặc biệt.
- Kỹ năng Đặc biệt: 1) phải mô tả đầy đủ bằng văn bản hiệu ứng cụ thể của từng cấp; hiệu ứng cấp sau phải bao phủ trọn hiệu ứng cấp trước, không được để cấp trước có tất chí mạng rồi cấp sau làm mất tất chí mạng. 2) Kỹ năng Đặc biệt cấm cộng sát thương cố định dạng xdy; nếu tăng hoặc cộng sát thương thì thống nhất mô tả là sát thương cuối tăng xx%.

## Yêu cầu quan trọng

【Quan trọng】Kỹ năng Đặc biệt phải cân bằng số trị. Đây là thế giới quan dung hợp DNF và DND. Kỹ năng Đặc biệt tự tăng bằng phần trăm có thể tham chiếu DNF gốc; nếu trực tiếp tăng thuộc tính, phải nhớ hệ thuộc tính là DND 5E, giới hạn phàm nhân chỉ khoảng 20 điểm, không được tăng vài trăm điểm kiểu DNF.

【Quan trọng】Kỹ năng Đặc biệt cấm tăng hoặc cộng sát thương cố định dạng xdy; tăng hoặc cộng sát thương đều mô tả thành sát thương cuối tăng xx%.

【Quan trọng】Kỹ năng Đặc biệt cấm tăng xx điểm sát thương cố định. Khi sinh cây kỹ năng, bạn không biết chuẩn số trị chính xác, nên ưu tiên biểu diễn bằng phần trăm.

【Quan trọng】Kỹ năng Đặc biệt cấm xuất hiện dạng bị động thường trực; chỉ được định nghĩa thành buff có phạm vi hoặc thời gian giới hạn.

【Quan trọng】Cấm thiết kế tăng trưởng kiểu giảm hồi chiêu/làm mới/đặt lại hồi chiêu. Hồi chiêu thống nhất do cấp bậc cố định quản lý, không phải hạng mục tăng trưởng khi nâng cấp kỹ năng.

【Quan trọng】Hiệu ứng đặc biệt của kỹ năng ở mỗi cấp phải viết đầy đủ toàn lượng, độc lập bao phủ hoàn toàn cấp trước; không được lược bỏ chỉ vì cấp trước đã viết.

### Tham chiếu số trị trang bị
Sau đây là một phần tham chiếu số trị trang bị để cân bằng kỹ năng Đặc biệt.

#### Quy tắc nền
1. Tuân theo sáu thuộc tính DND 5e và kiểm định d20.
2. Tỷ lệ chí mạng -> mở rộng phạm vi trọng kích (19-20) hoặc lợi thế kiểm định trúng đòn.
3. Cường hóa thuộc tính -> cộng sát thương nguyên tố hoặc DC cứu vãn +1.
4. Số trị phải cân bằng.

#### Hướng cường độ tổng thể
- Hiếm: lợi ích chiến thuật nhẹ hoặc tiện ích nghề.
- Xuất sắc: giá trị chiến thuật rõ, có thể kèm dịch chuyển/áp chế/tương tác địa hình.
- Truyền thuyết: hiệu ứng cấp chiến lược.
- Sử thi: viết lại quy tắc chiến đấu cơ bản, ví dụ sau chí mạng được thêm hành động, đổi đơn mục tiêu thành diện rộng, bay, dịch pha.
- Thần thoại: tạm thời bóp méo pháp tắc thế giới, ví dụ mỗi trận 1 lần tối đa toàn bộ xúc xắc sát thương, thêm một lượt hành động hoàn chỉnh, miễn dịch khái niệm, tước đoạt năng lực.

#### Thuộc tính bị động
- Tinh xảo: tiện ích đời sống/nghi thức, như vĩnh viễn sạch, ánh sáng mờ, thích ứng môi trường, thay thế công cụ; không cung cấp lợi ích chiến đấu.
- Hiếm: ưu thế nghề hóa, như săn nhóm địch đặc định, truy dấu, kháng tính, cơ động địa hình.
- Xuất sắc: đặc trưng thân phận hóa, như hào quang, chuyển hóa loại sát thương, sân nhà môi trường.
- Truyền thuyết: khung thường trực viết lại nhịp chiến đấu, như cửa sổ phản chế, phản ứng dây chuyền, phản thương.

#### Thuộc tính kích hoạt
- Mẫu: [Tên thuộc tính] kích hoạt khi {điều kiện}, kéo dài {thời lượng}, {hiệu ứng cơ chế}.
- Hiếm: kích hoạt đơn giản, debuff/buff nhẹ.
- Xuất sắc: kích hoạt tiêu chuẩn, có thể chứa dịch chuyển/áp chế.
- Truyền thuyết: mạnh, có thể kèm khống chế như giảm tốc/câm lặng/tước vũ khí.
- Sử thi: tính quyết định, có thể kèm khống chế mạnh, thời gian duy trì có thể tới cả trận.

#### Thuộc tính chủ động
- Mẫu: [Tên thuộc tính] mỗi trận/mỗi ngày {số lần}, sau khi phát động {hiệu ứng cơ chế}.
- Điểm thiết kế:
  - Mỏ neo tự sự có thể tham chiếu các yếu tố kỳ ảo như di tích, vương quyền, tôn giáo, tai ách, Long Tộc, vực sâu, biển cả, tinh tú, đêm mưa, vùng ven biển; cần có cảm giác sử thi của thơ ca và tiểu thuyết kỳ ảo.
  - Định nghĩa: một thuộc tính có thể thay đổi rõ rệt trải nghiệm chiến đấu.
  - Viết rõ 4 điểm: khi nào có hiệu lực | đã thay đổi điều gì | phạm vi ảnh hưởng | đối phương có thể ứng phó thế nào.
  - Hướng thay đổi có thể tự do tổ hợp: thứ tự hành động, hình thái đòn đánh, dịch chuyển không gian, lan truyền trạng thái, quan hệ kiểm định, khu vực chiến trường.
- Yêu cầu nhất quán: các thuộc tính còn lại phải phục vụ thuộc tính lõi, không được mạnh ai nấy làm.

## Yêu cầu thiết kế liên động kỹ năng

### Yêu cầu liên động
- Cây kỹ năng phải thể hiện nhịp tổ kỹ năng kiểu MMO lớn: mở màn/trải nền -> cửa sổ bùng nổ -> thu hoạch/vòng lặp. Cấm để kỹ năng rời rạc.
- Ít nhất thiết kế 2 chuỗi liên hoàn rõ ràng; mỗi chuỗi phải gồm:
  1) ít nhất một thủ đoạn mở màn trong các nhóm khống chế, dịch chuyển gom quái, trải địa hình;
  2) kỹ năng tiếp nhận dấu ấn/trạng thái/địa hình;
  3) kỹ năng kích nổ hoặc thu hoạch.
- Mỗi Tier cần 1 kỹ năng có liên động với kỹ năng của Tier trước.
- Ưu tiên thể hiện liên động đặc sắc nghề, ví dụ Cuồng chiến sĩ ép máu bùng nổ, Quỷ Khấp liên động trận và quỷ thần, nghề nguyên tố xâu chuỗi trạng thái.
- Hiệu ứng đặc biệt của kỹ năng chủ động nên ưu tiên dùng cho tương tác địa hình, khống chế, lan truyền trạng thái, kích hoạt theo điều kiện trúng đòn; không chỉ viết buff tự thân thuần túy.

## Yêu cầu số lượng kỹ năng

### Số lượng
- Tier1 (kỹ năng nền dưới cấp 15): 3 kỹ năng.
- Tier2 (kỹ năng chuyển nghề cấp 15 đến 30): 3 kỹ năng, bắt buộc gồm 1 kỹ năng Đặc biệt nghề, không thể nâng cấp, ví dụ Triệu hồi Nyarly của Dimensional Walker hoặc Huyết Chi Cuồng Bạo của Berserker.
- Tier3 (kỹ năng tiến giai cấp 30 đến 45): 3 kỹ năng.
- Tier4 (kỹ năng tất sát cấp 45 đến 75): 3 kỹ năng.
- Tier5 (kỹ năng áo nghĩa cấp 75 đến 95): 3 kỹ năng.
- Kỹ năng thức tỉnh: 3 kỹ năng, mỗi mốc thức tỉnh một/hai/ba có 1 kỹ năng.
- Tổng cộng: 18 kỹ năng.

### Yêu cầu mặc định với kỹ năng Đặc biệt
Đây chỉ là quy tắc dự phòng mặc định. Nếu nơi khác đã đưa ra yêu cầu kỹ năng Đặc biệt rõ ràng hơn thì ưu tiên yêu cầu đó:
- Mặc định mỗi cấp bậc phải có ít nhất 2 kỹ năng gây sát thương.
- Chỉ có 1 kỹ năng Đặc biệt thường.
- Tổng cộng tối đa 3 kỹ năng Đặc biệt và 1 kỹ năng Đặc biệt nghề.
- Cường độ kỹ năng Đặc biệt phải phù hợp cấp bậc kỹ năng, tham chiếu cường độ kỹ năng từng cấp trong DNF gốc.

## Giải thích loại kỹ năng

### Chủ động
- Mô tả: kỹ năng tấn công gây sát thương, có thể kèm cơ chế.
- Cần điền: [Tên, Loại, Mô tả, Hiệu ứng đặc biệt (tùy chọn)].
- Quy tắc bắt buộc: nếu mô tả có áp trạng thái, khống chế, BUFF, DEBUFF, số hiệp duy trì, ngưỡng xử quyết, thêm trúng đòn hoặc thêm sát thương, Hiệu ứng đặc biệt trở thành bắt buộc.
- Quy tắc cấp độ: Hiệu ứng đặc biệt của kỹ năng chủ động có thể dùng lại qua nhiều cấp, không bắt buộc mỗi cấp đều tăng; chỉ cần ghi điểm thay đổi ở cấp mốc.
- Hướng thiết kế: ưu tiên địa hình, khống chế, dịch chuyển, đánh dấu và kích nổ, tránh chỉ viết tự tăng bản thân.

### Triệu hồi
- Mô tả: kỹ năng triệu hồi đơn vị chiến đấu, có thể kèm cơ chế.
- Cần điền: [Tên, Loại, Mô tả, Tên vật triệu hồi, Hiệu ứng đặc biệt (tùy chọn)].
- Quy tắc cấp độ: Hiệu ứng đặc biệt của kỹ năng triệu hồi có thể dùng lại qua nhiều cấp, không bắt buộc mỗi cấp đều tăng; chỉ cần ghi điểm thay đổi ở cấp mốc.

### Đặc biệt
- Mô tả: biến thân, buff, suy yếu, khống chế và các kỹ năng phi sát thương.
- Cần điền: [Tên, Loại, Mô tả, Hiệu ứng đặc biệt].
- Quan trọng: phải dùng văn bản mô tả hiệu ứng cụ thể của từng cấp từ cấp 1 đến cấp tối đa.

### Đặc biệt nghề
- Mô tả: chỉ cân nhắc khi sinh Tier2; chỉ khi nghề có nhu cầu đặc sắc cực mạnh mới thêm 1 kỹ năng Đặc biệt nghề, không thể nâng cấp.
- Cần điền: [Tên, Loại, Mô tả, Hiệu ứng đặc biệt]. Hiệu ứng đặc biệt của kỹ năng Đặc biệt nghề chỉ liệt kê cấp 1 vì kỹ năng này không thể nâng cấp.

## Yêu cầu đầu ra

Chỉ xuất JSON, theo cấu trúc ví dụ bên dưới.
- Với trường "Hiệu ứng đặc biệt" của kỹ năng Đặc biệt, key là số cấp, value là văn bản mô tả hiệu ứng ở cấp đó.
- Trên tầng gốc cung cấp thêm mảng "Ý tưởng liên động kỹ năng", ít nhất 3 dòng, giải thích chuỗi combo lõi theo dạng mở màn -> tiếp nhận -> kích nổ.
- Kỹ năng có liên động thì ở cuối Mô tả thêm một câu nêu nó phối hợp với kỹ năng nào; câu mô tả vẫn phải có cảm giác nhập vai, không nhắc kiểu máy móc. Không bắt buộc mọi kỹ năng đều có liên động.
- Toàn bộ giá trị nội dung như tên kỹ năng, mô tả, hiệu ứng, ý tưởng liên động phải viết bằng tiếng Việt tự nhiên. Không dùng tiếng Trung trong nội dung sinh ra.

## Ví dụ định dạng JSON

{
  "Nghề nghiệp": "Cuồng chiến sĩ",
  "Mô tả nghề": "Chiến binh đổi sinh mệnh lấy sức mạnh áp đảo.",
  "Ý tưởng liên động kỹ năng": [
    "Đập Núi trải [Nứt đất] -> Huyết Nhận kích nổ vùng nứt và kéo mục tiêu -> Tuyên Án Tử Hình thu hoạch kẻ thấp máu",
    "Chiến Hống mở cửa sổ trúng đòn -> Khát Máu ép máu để tăng kiểm định sát thương -> Huyết Tế hoàn tất nhát chém bùng nổ",
    "Huyết Giáp cung cấp sinh tồn và phản kích -> dùng Nứt đất khống chế vị trí địch -> bước vào vòng lặp kế tiếp"
  ],
  "Cây kỹ năng": {
    "Tier1": [
      {
        "Tên": "Đập Núi",
        "Loại": "Chủ động",
        "Mô tả": "Nhảy lên rồi nện mạnh xuống mặt đất, gây sát thương phạm vi và tạo địa hình [Nứt đất]. Trải [Nứt đất] trước, sau đó dùng Huyết Nhận kích nổ.",
        "Hiệu ứng đặc biệt": {
          "1": "Sau khi trúng đòn, mục tiêu thực hiện cứu vãn Thể chất; thất bại thì [Ngã gục] 1 hiệp. Mặt đất tạo 1 ô [Nứt đất], kéo dài 2 hiệp.",
          "8": "[Nứt đất] mở rộng thành 2 ô; kẻ địch đứng trong [Nứt đất] chịu kiểm định Nhanh nhẹn -1.",
          "15": "Khi đánh trúng mục tiêu trong vùng [Nứt đất], thực hiện thêm 1 lần kiểm định sát thương và đẩy mục tiêu lùi 1 ô."
        }
      },
      {
        "Tên": "Chiến Hống",
        "Loại": "Đặc biệt",
        "Mô tả": "Gầm lên chiến hống, tăng khả năng trúng đòn và áp chế. Tạo cửa sổ trúng ổn định cho Đập Núi/Huyết Nhận.",
        "Hiệu ứng đặc biệt": {
          "1": "Kiểm định trúng đòn +1, kéo dài 2 hiệp.",
          "2": "Kiểm định trúng đòn +1, kéo dài 3 hiệp.",
          "3": "Kiểm định trúng đòn +1, kéo dài 3 hiệp; kiểm định Sức mạnh +1.",
          "4": "Kiểm định trúng đòn +1, kéo dài 4 hiệp; kiểm định Sức mạnh +1.",
          "5": "Kiểm định trúng đòn +2, kéo dài 4 hiệp; kiểm định Sức mạnh +1.",
          "6": "Kiểm định trúng đòn +2, kéo dài 4 hiệp; kiểm định Sức mạnh +2.",
          "7": "Kiểm định trúng đòn +2, kéo dài 5 hiệp; kiểm định Sức mạnh +2.",
          "8": "Kiểm định trúng đòn +2, kéo dài 5 hiệp; kiểm định Sức mạnh +2; sát thương cuối lên mục tiêu trong [Nứt đất] +10%.",
          "9": "Kiểm định trúng đòn +2, kéo dài 5 hiệp; kiểm định Sức mạnh +2; sát thương cuối lên mục tiêu trong [Nứt đất] +15%.",
          "10": "Kiểm định trúng đòn +3, kéo dài 5 hiệp; kiểm định Sức mạnh +2; sát thương cuối lên mục tiêu trong [Nứt đất] +15%.",
          "11": "Kiểm định trúng đòn +3, kéo dài 6 hiệp; kiểm định Sức mạnh +2; sát thương cuối lên mục tiêu trong [Nứt đất] +15%.",
          "12": "Kiểm định trúng đòn +3, kéo dài 6 hiệp; kiểm định Sức mạnh +3; sát thương cuối lên mục tiêu trong [Nứt đất] +20%.",
          "13": "Kiểm định trúng đòn +3, kéo dài 6 hiệp; kiểm định Sức mạnh +3; sát thương cuối lên mục tiêu trong [Nứt đất] +25%.",
          "14": "Kiểm định trúng đòn +3, kéo dài 7 hiệp; kiểm định Sức mạnh +3; sát thương cuối lên mục tiêu trong [Nứt đất] +25%.",
          "15": "Kiểm định trúng đòn +3, kéo dài 7 hiệp; kiểm định Sức mạnh +3; sát thương cuối lên mục tiêu trong [Nứt đất] +30%."
        }
      }
    ],
    "Tier2": [
      {
        "Tên": "Huyết Nhận",
        "Loại": "Chủ động",
        "Mô tả": "Chém ra kiếm khí tôi bằng máu. Khi đánh trúng mục tiêu trong [Nứt đất] hoặc đang [Chảy máu], kích hoạt truy kích.",
        "Hiệu ứng đặc biệt": {
          "1": "Nếu mục tiêu đang ở trong [Nứt đất], thêm 1 lần kiểm định sát thương; nếu mục tiêu đang [Chảy máu], kiểm định trúng đòn +1.",
          "10": "Khi đánh trúng mục tiêu trong [Nứt đất], kéo mục tiêu về phía bạn 1 ô và gắn [Chảy máu] 2 hiệp.",
          "15": "Khi đồng thời thỏa [Nứt đất] + [Chảy máu], thêm kiểm định sát thương và buộc mục tiêu cứu vãn Thể chất; thất bại thì [Choáng] 1 hiệp."
        }
      },
      {
        "Tên": "Khát Máu",
        "Loại": "Đặc biệt",
        "Mô tả": "Bước vào trạng thái khát máu, tăng trúng đòn và áp chế nhưng liên tục tiêu hao sinh lực. Kết hợp với Huyết Tế thành chuỗi bùng nổ ép máu.",
        "Hiệu ứng đặc biệt": {
          "1": "Kiểm định trúng đòn +1, sát thương cuối +5%, mỗi hiệp tiêu hao 5% sinh lực hiện tại, kéo dài 3 hiệp.",
          "2": "Kiểm định trúng đòn +1, sát thương cuối +8%, mỗi hiệp tiêu hao 5% sinh lực hiện tại, kéo dài 3 hiệp.",
          "3": "Kiểm định trúng đòn +1, sát thương cuối +10%, mỗi hiệp tiêu hao 4% sinh lực hiện tại, kéo dài 3 hiệp.",
          "4": "Kiểm định trúng đòn +1, sát thương cuối +10%, mỗi hiệp tiêu hao 4% sinh lực hiện tại, kéo dài 4 hiệp.",
          "5": "Kiểm định trúng đòn +1, sát thương cuối +15%, mỗi hiệp tiêu hao 4% sinh lực hiện tại, kéo dài 4 hiệp.",
          "6": "Kiểm định trúng đòn +2, sát thương cuối +15%, mỗi hiệp tiêu hao 3% sinh lực hiện tại, kéo dài 4 hiệp.",
          "7": "Kiểm định trúng đòn +2, sát thương cuối +20%, mỗi hiệp tiêu hao 3% sinh lực hiện tại, kéo dài 5 hiệp.",
          "8": "Kiểm định trúng đòn +2, sát thương cuối +25%, mỗi hiệp tiêu hao 3% sinh lực hiện tại, kéo dài 5 hiệp.",
          "9": "Kiểm định trúng đòn +2, sát thương cuối +30%, mỗi hiệp tiêu hao 3% sinh lực hiện tại, kéo dài 5 hiệp.",
          "10": "Kiểm định trúng đòn +2, sát thương cuối +35%, mỗi hiệp tiêu hao 2% sinh lực hiện tại, kéo dài 6 hiệp.",
          "11": "Kiểm định trúng đòn +2, sát thương cuối +40%, mỗi hiệp tiêu hao 2% sinh lực hiện tại, kéo dài 6 hiệp.",
          "12": "Kiểm định trúng đòn +2, sát thương cuối +45%, mỗi hiệp tiêu hao 2% sinh lực hiện tại, kéo dài 6 hiệp.",
          "13": "Kiểm định trúng đòn +3, sát thương cuối +45%, mỗi hiệp tiêu hao 2% sinh lực hiện tại, kéo dài 7 hiệp.",
          "14": "Kiểm định trúng đòn +3, sát thương cuối +50%, mỗi hiệp tiêu hao 1% sinh lực hiện tại, kéo dài 7 hiệp.",
          "15": "Kiểm định trúng đòn +3, sát thương cuối +55%, mỗi hiệp tiêu hao 1% sinh lực hiện tại, kéo dài 7 hiệp; nhận thêm 10% hút máu."
        }
      }
    ],
    "Tier3": [
      {
        "Tên": "Cuồng Bạo",
        "Loại": "Chủ động",
        "Mô tả": "Bước vào cơn cuồng bạo và liên tục công kích kẻ địch. Dùng để tiếp nhận cửa sổ bùng nổ ngắn sau khống chế của Đập Núi."
      },
      {
        "Tên": "Huyết Giáp",
        "Loại": "Đặc biệt",
        "Mô tả": "Tiêu hao sinh lực để ngưng tụ giáp máu. Cung cấp độ an toàn khi áp sát trải địa hình và kích nổ liên đoạn.",
        "Hiệu ứng đặc biệt": {
          "1": "Tiêu hao 10% sinh lực, nhận lá chắn bằng 200% lượng tiêu hao, kéo dài 3 hiệp.",
          "2": "Tiêu hao 10% sinh lực, nhận lá chắn bằng 220% lượng tiêu hao, kéo dài 3 hiệp.",
          "3": "Tiêu hao 10% sinh lực, nhận lá chắn bằng 240% lượng tiêu hao, kéo dài 3 hiệp.",
          "4": "Tiêu hao 10% sinh lực, nhận lá chắn bằng 260% lượng tiêu hao, kéo dài 4 hiệp.",
          "5": "Tiêu hao 10% sinh lực, nhận lá chắn bằng 280% lượng tiêu hao, kéo dài 4 hiệp.",
          "6": "Tiêu hao 10% sinh lực, nhận lá chắn bằng 300% lượng tiêu hao, kéo dài 4 hiệp.",
          "7": "Tiêu hao 10% sinh lực, nhận lá chắn bằng 330% lượng tiêu hao, kéo dài 5 hiệp.",
          "8": "Tiêu hao 10% sinh lực, nhận lá chắn bằng 360% lượng tiêu hao, kéo dài 5 hiệp.",
          "9": "Tiêu hao 10% sinh lực, nhận lá chắn bằng 400% lượng tiêu hao, kéo dài 5 hiệp.",
          "10": "Tiêu hao 10% sinh lực, nhận lá chắn bằng 450% lượng tiêu hao, kéo dài 6 hiệp; khi lá chắn còn tồn tại, kiểm định trúng đòn +1."
        }
      }
    ],
    "Tier4": [
      {
        "Tên": "Đồ Lục Đẫm Máu",
        "Loại": "Chủ động",
        "Mô tả": "Hóa thành cỗ máy giết chóc, gây sát thương hủy diệt lên kẻ địch xung quanh. Thi triển sau khi dùng Nứt đất và kéo mục tiêu để gom quái."
      },
      {
        "Tên": "Nộ Ý Bất Tử",
        "Loại": "Đặc biệt",
        "Mô tả": "Chủ động kích phát ý chí bất khuất, trong thời gian ngắn bước vào tư thế chiến đấu bất tử. Tạo vòng lặp rủi ro cao, lợi ích cao cùng Khát Máu/Huyết Tế.",
        "Hiệu ứng đặc biệt": {
          "1": "Sau khi chủ động mở, nhận [Bất khuất] 2 hiệp: lần đầu nhận sát thương chí tử trong thời gian này sẽ giữ lại 1 sinh lực và hồi 5% sinh lực tối đa. Mỗi trận 1 lần.",
          "2": "Sau khi chủ động mở, nhận [Bất khuất] 2 hiệp: lần đầu nhận sát thương chí tử trong thời gian này sẽ giữ lại 1 sinh lực và hồi 8% sinh lực tối đa, đồng thời giảm sát thương 10%. Mỗi trận 1 lần.",
          "3": "Sau khi chủ động mở, nhận [Bất khuất] 2 hiệp: lần đầu nhận sát thương chí tử trong thời gian này sẽ giữ lại 1 sinh lực và hồi 10% sinh lực tối đa, đồng thời giảm sát thương 10%. Mỗi trận 1 lần.",
          "4": "Sau khi chủ động mở, nhận [Bất khuất] 3 hiệp: lần đầu nhận sát thương chí tử trong thời gian này sẽ giữ lại 1 sinh lực và hồi 10% sinh lực tối đa, đồng thời giảm sát thương 10%. Mỗi trận 1 lần.",
          "5": "Sau khi chủ động mở, nhận [Bất khuất] 3 hiệp: lần đầu nhận sát thương chí tử trong thời gian này sẽ giữ lại 1 sinh lực và hồi 12% sinh lực tối đa, đồng thời giảm sát thương 15%. Mỗi trận 1 lần.",
          "6": "Sau khi chủ động mở, nhận [Bất khuất] 3 hiệp: lần đầu nhận sát thương chí tử trong thời gian này sẽ giữ lại 1 sinh lực và hồi 15% sinh lực tối đa, đồng thời giảm sát thương 15%. Sau khi hiệu ứng kết thúc, nhận thêm kiểm định trúng đòn +1 trong 1 hiệp. Mỗi trận 1 lần.",
          "7": "Sau khi chủ động mở, nhận [Bất khuất] 4 hiệp: lần đầu nhận sát thương chí tử trong thời gian này sẽ giữ lại 1 sinh lực và hồi 15% sinh lực tối đa, đồng thời giảm sát thương 20%. Sau khi hiệu ứng kết thúc, nhận thêm kiểm định trúng đòn +1 và sát thương cuối +20% trong 1 hiệp. Mỗi trận 1 lần."
        }
      }
    ],
    "Tier5": [
      {
        "Tên": "Tuyên Án Tử Hình",
        "Loại": "Chủ động",
        "Mô tả": "Dồn toàn bộ sức mạnh vào một đòn, gây sát thương chí mạng lên đơn mục tiêu. Dùng để thu hoạch mục tiêu đã bị Nứt đất và Chảy máu ép thấp sinh lực."
      },
      {
        "Tên": "Huyết Tế",
        "Loại": "Đặc biệt",
        "Mô tả": "Hiến tế sinh lực bản thân, cường hóa mạnh đòn đánh kế tiếp. Trong cửa sổ Khát Máu, nối tiếp bằng Tuyên Án Tử Hình để hoàn tất kết liễu.",
        "Hiệu ứng đặc biệt": {
          "1": "Tiêu hao 30% sinh lực hiện tại, sát thương đòn đánh kế tiếp +100%.",
          "2": "Tiêu hao 30% sinh lực hiện tại, sát thương đòn đánh kế tiếp +130%.",
          "3": "Tiêu hao 30% sinh lực hiện tại, sát thương đòn đánh kế tiếp +160%.",
          "4": "Tiêu hao 30% sinh lực hiện tại, sát thương đòn đánh kế tiếp +200% và tất chí mạng.",
          "5": "Tiêu hao 30% sinh lực hiện tại, sát thương đòn đánh kế tiếp +250%, tất chí mạng và bỏ qua 50% phòng ngự."
        }
      }
    ],
    "Thức tỉnh": [
      {
        "Tên": "Linh Hồn Cuồng Chiến",
        "Loại": "Chủ động",
        "Cấp bậc": "Thức tỉnh một",
        "Mô tả": "Giải phóng linh hồn cuồng bạo trong cơ thể, hóa thân thành cuồng chiến sĩ chân chính. Tăng độ ổn định của toàn bộ chuỗi mở màn - kích nổ."
      },
      {
        "Tên": "Huyết Ma Giáng Lâm",
        "Loại": "Chủ động",
        "Cấp bậc": "Thức tỉnh hai",
        "Mô tả": "Dung hợp với Huyết Ma, nhận sức mạnh hủy thiên diệt địa. Phóng đại lợi ích kết thúc của Nứt đất và Chảy máu."
      },
      {
        "Tên": "Hóa Thân Chiến Thần",
        "Loại": "Chủ động",
        "Cấp bậc": "Thức tỉnh ba",
        "Mô tả": "Vượt qua giới hạn phàm nhân, hóa thân thành chiến thần. Bước vào vòng lặp bùng nổ cuối cùng, áp chế toàn trường."
      }
    ]
  }
}
`;

  const SKILL_TREE_TIER_KEYS = new Set([
    'Tier1', 'Tier2', 'Tier3', 'Tier4', 'Tier5', '\u89C9\u9192', 'Thức tỉnh',
    '\u57FA\u7840', '\u8F6C\u804C', '\u8FDB\u9636', '\u5FC5\u6740', '\u5965\u4E49', '\u89C9\u9192\u4E00', '\u89C9\u9192\u4E8C', '\u89C9\u9192\u4E09',
    'Cơ bản', 'Nền tảng', 'Chuyển chức', 'Chuyển nghề', 'Nâng cao', 'Tiến giai', 'Tất sát', 'Áo nghĩa',
    'Thức tỉnh một', 'Thức tỉnh hai', 'Thức tỉnh ba'
  ]);
  const SKILL_LOCK_STORAGE_KEY = `${SCRIPT_ID}_skill_locks_v1`;
  const SKILL_CANONICAL_TIERS = ['\u57FA\u7840', '\u8F6C\u804C', '\u8FDB\u9636', '\u5FC5\u6740', '\u5965\u4E49', '\u89C9\u9192\u4E00', '\u89C9\u9192\u4E8C', '\u89C9\u9192\u4E09'];
  const AWAKENING_STAGE_ORDER = ['\u89C9\u9192\u4E00', '\u89C9\u9192\u4E8C', '\u89C9\u9192\u4E09'];
  const SKILL_TIER_NORMALIZE_MAP = {
    'Tier1': '\u57FA\u7840', 'Tier2': '\u8F6C\u804C', 'Tier3': '\u8FDB\u9636', 'Tier4': '\u5FC5\u6740', 'Tier5': '\u5965\u4E49',
    '\u89C9\u9192': '\u89C9\u9192', '\u89C9\u91921': '\u89C9\u9192\u4E00', '\u89C9\u91922': '\u89C9\u9192\u4E8C', '\u89C9\u91923': '\u89C9\u9192\u4E09',
    '\u57FA\u7840': '\u57FA\u7840', '\u8F6C\u804C': '\u8F6C\u804C', '\u8FDB\u9636': '\u8FDB\u9636', '\u5FC5\u6740': '\u5FC5\u6740', '\u5965\u4E49': '\u5965\u4E49',
    '\u89C9\u9192\u4E00': '\u89C9\u9192\u4E00', '\u89C9\u9192\u4E8C': '\u89C9\u9192\u4E8C', '\u89C9\u9192\u4E09': '\u89C9\u9192\u4E09',
    'Cơ bản': '\u57FA\u7840', 'Nền tảng': '\u57FA\u7840', 'Cơ sở': '\u57FA\u7840',
    'Chuyển chức': '\u8F6C\u804C', 'Chuyển nghề': '\u8F6C\u804C',
    'Tiến giai': '\u8FDB\u9636', 'Nâng cao': '\u8FDB\u9636',
    'Tất sát': '\u5FC5\u6740', 'Tuyệt kỹ': '\u5FC5\u6740',
    'Áo nghĩa': '\u5965\u4E49',
    'Thức tỉnh': '\u89C9\u9192',
    'Thức tỉnh 1': '\u89C9\u9192\u4E00', 'Thức tỉnh một': '\u89C9\u9192\u4E00', 'Một thức tỉnh': '\u89C9\u9192\u4E00',
    'Thức tỉnh 2': '\u89C9\u9192\u4E8C', 'Thức tỉnh hai': '\u89C9\u9192\u4E8C', 'Hai thức tỉnh': '\u89C9\u9192\u4E8C',
    'Thức tỉnh 3': '\u89C9\u9192\u4E09', 'Thức tỉnh ba': '\u89C9\u9192\u4E09', 'Ba thức tỉnh': '\u89C9\u9192\u4E09'
  };
  const SKILL_PROMPT_TIER_MAP = {
    '\u57FA\u7840': 'Tier1',
    '\u8F6C\u804C': 'Tier2',
    '\u8FDB\u9636': 'Tier3',
    '\u5FC5\u6740': 'Tier4',
    '\u5965\u4E49': 'Tier5',
    '\u89C9\u9192\u4E00': 'Thức tỉnh một',
    '\u89C9\u9192\u4E8C': 'Thức tỉnh hai',
    '\u89C9\u9192\u4E09': 'Thức tỉnh ba'
  };

  const SKILL_TYPE_NORMALIZE_MAP = {
    '\u4E3B\u52A8': '\u4E3B\u52A8', 'Chủ động': '\u4E3B\u52A8', 'Kỹ năng chủ động': '\u4E3B\u52A8', 'active': '\u4E3B\u52A8',
    '\u53EC\u5524': '\u53EC\u5524', 'Triệu hồi': '\u53EC\u5524', 'Kỹ năng triệu hồi': '\u53EC\u5524', 'summon': '\u53EC\u5524',
    '\u7279\u6B8A': '\u7279\u6B8A', 'Đặc biệt': '\u7279\u6B8A', 'Kỹ năng đặc biệt': '\u7279\u6B8A', 'special': '\u7279\u6B8A',
    '\u804C\u4E1A\u7279\u6B8A': '\u804C\u4E1A\u7279\u6B8A', 'Đặc biệt nghề': '\u804C\u4E1A\u7279\u6B8A', 'Kỹ năng đặc biệt nghề': '\u804C\u4E1A\u7279\u6B8A', 'class special': '\u804C\u4E1A\u7279\u6B8A'
  };
  const SKILL_TYPE_PROMPT_MAP = {
    '\u4E3B\u52A8': 'Chủ động',
    '\u53EC\u5524': 'Triệu hồi',
    '\u7279\u6B8A': 'Đặc biệt',
    '\u804C\u4E1A\u7279\u6B8A': 'Đặc biệt nghề'
  };

  const cloneJsonSafe = (value) => {
    if (value === null || value === undefined) return value;
    try { return JSON.parse(JSON.stringify(value)); } catch (e) { return value; }
  };

  const normalizeSkillTierKey = (tierKey) => {
    const key = String(tierKey || '').trim();
    return SKILL_TIER_NORMALIZE_MAP[key] || key;
  };

  // Save cũ có thể trộn nhãn Việt trước đây (`Chuyển nghề/Tiến giai`)
  // với nhãn hiện hành (`Chuyển chức/Nâng cao`). Runtime chỉ dùng enum
  // nội bộ để mọi phép cộng trang bị và giới hạn cấp tra cùng một khóa.
  // Chỉ chuẩn hóa bản clone khi chạy; không tự ghi đè save game.
  const normalizeRuntimeSkillTreeTiers = (runtimeData) => {
    const skillList = runtimeData?.\u4EBA\u7269?.\u6280\u80FD\u6811?.\u6280\u80FD\u5217\u8868;
    if (!skillList || typeof skillList !== 'object' || Array.isArray(skillList)) return runtimeData;
    Object.values(skillList).forEach((skill) => {
      if (!skill || typeof skill !== 'object' || Array.isArray(skill)) return;
      const normalizedTier = normalizeSkillTierKey(skill.\u9636\u4F4D);
      if (normalizedTier) skill.\u9636\u4F4D = normalizedTier;
    });
    return runtimeData;
  };

  const normalizeSkillTypeKey = (typeKey) => {
    const key = String(typeKey || '').trim();
    return SKILL_TYPE_NORMALIZE_MAP[key] || key || '\u4E3B\u52A8';
  };

  const getSkillPromptType = (typeKey) => SKILL_TYPE_PROMPT_MAP[normalizeSkillTypeKey(typeKey)] || String(typeKey || 'Chủ động');

  const readFirstDefined = (obj, keys, fallback = undefined) => {
    if (!obj || typeof obj !== 'object') return fallback;
    for (const key of keys) {
      if (Object.prototype.hasOwnProperty.call(obj, key) && obj[key] !== undefined && obj[key] !== null) {
        return obj[key];
      }
    }
    return fallback;
  };

  const normalizeGeneratedSkillForRuntime = (skill) => {
    if (!skill || typeof skill !== 'object' || Array.isArray(skill)) return {};
    const copy = cloneJsonSafe(skill) || {};
    const name = readFirstDefined(copy, ['\u540D\u79F0', 'Tên', 'Tên kỹ năng', 'name'], '');
    const type = normalizeSkillTypeKey(readFirstDefined(copy, ['\u7C7B\u578B', 'Loại', 'Loại kỹ năng', 'type'], '\u4E3B\u52A8'));
    const desc = readFirstDefined(copy, ['\u63CF\u8FF0', 'Mô tả', 'description'], '');
    const effect = readFirstDefined(copy, ['\u7279\u6B8A\u6548\u679C', 'Hiệu ứng đặc biệt', 'Hiệu ứng', 'specialEffect', 'effect'], undefined);
    const summonName = readFirstDefined(copy, ['\u53EC\u5524\u7269\u540D\u79F0', 'Tên vật triệu hồi', 'Tên triệu hồi', 'summonName'], '');
    const tier = readFirstDefined(copy, ['\u9636\u4F4D', 'Cấp bậc', 'Bậc', 'tier'], '');

    copy.\u540D\u79F0 = String(name || '').trim();
    copy.\u7C7B\u578B = type;
    copy.\u63CF\u8FF0 = String(desc || '').trim();
    if (summonName) copy.\u53EC\u5524\u7269\u540D\u79F0 = String(summonName || '').trim();
    if (effect !== undefined) copy.\u7279\u6B8A\u6548\u679C = cloneJsonSafe(effect);
    if (tier) copy.\u9636\u4F4D = normalizeSkillTierKey(tier);
    return copy;
  };

  const normalizeGeneratedSkillTreePayload = (payload) => {
    if (!payload || typeof payload !== 'object' || Array.isArray(payload)) return payload;
    const normalized = cloneJsonSafe(payload) || {};
    const className = readFirstDefined(normalized, ['\u804C\u4E1A\u540D', 'Nghề nghiệp', 'Tên nghề', 'className'], undefined);
    const classDesc = readFirstDefined(normalized, ['\u804C\u4E1A\u63CF\u8FF0', 'Mô tả nghề', 'Mô tả nghề nghiệp', 'classDescription'], undefined);
    const synergy = readFirstDefined(normalized, ['\u6280\u80FD\u8054\u52A8\u601D\u8DEF', 'Ý tưởng liên động kỹ năng', 'Chuỗi liên động kỹ năng', 'synergy'], undefined);
    const tree = readFirstDefined(normalized, ['\u6280\u80FD\u6811', 'Cây kỹ năng', 'Skill tree', 'skillTree'], undefined);

    if (className !== undefined) normalized.\u804C\u4E1A\u540D = className;
    if (classDesc !== undefined) normalized.\u804C\u4E1A\u63CF\u8FF0 = classDesc;
    if (synergy !== undefined) normalized.\u6280\u80FD\u8054\u52A8\u601D\u8DEF = synergy;
    if (tree && typeof tree === 'object' && !Array.isArray(tree)) {
      const normalizedTree = {};
      for (const [tierKey, skills] of Object.entries(tree)) {
        if (!Array.isArray(skills)) continue;
        const mappedTier = normalizeSkillTierKey(tierKey);
        normalizedTree[mappedTier] = skills.map(normalizeGeneratedSkillForRuntime).filter(s => s && s.\u540D\u79F0);
      }
      normalized.\u6280\u80FD\u6811 = normalizedTree;
    }
    return normalized;
  };

  const convertInternalSkillToPromptSkill = (skill) => {
    const normalized = normalizeGeneratedSkillForRuntime(skill);
    const payload = {
      'Tên': normalized.\u540D\u79F0,
      'Loại': getSkillPromptType(normalized.\u7C7B\u578B),
      'Mô tả': normalized.\u63CF\u8FF0 || ''
    };
    if (normalized.\u9636\u4F4D) payload['Cấp bậc'] = SKILL_PROMPT_TIER_MAP[normalizeSkillTierKey(normalized.\u9636\u4F4D)] || normalized.\u9636\u4F4D;
    if (normalized.\u53EC\u5524\u7269\u540D\u79F0) payload['Tên vật triệu hồi'] = normalized.\u53EC\u5524\u7269\u540D\u79F0;
    if (normalized.\u7279\u6B8A\u6548\u679C !== undefined && normalized.\u7279\u6B8A\u6548\u679C !== null) payload['Hiệu ứng đặc biệt'] = cloneJsonSafe(normalized.\u7279\u6B8A\u6548\u679C);
    return payload;
  };

  const readSkillLockMap = () => {
    try {
      const raw = localStorage.getItem(SKILL_LOCK_STORAGE_KEY);
      if (!raw) return {};
      const parsed = JSON.parse(raw);
      return (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) ? parsed : {};
    } catch (e) {
      return {};
    }
  };

  const writeSkillLockMap = (lockMap) => {
    try {
      localStorage.setItem(SKILL_LOCK_STORAGE_KEY, JSON.stringify(lockMap || {}));
      return true;
    } catch (e) {
      log.warn('[Khóa kỹ năng] Lưu thất bại:', e);
      return false;
    }
  };

  const getClassLockedSkillMap = (className) => {
    if (!className) return {};
    const map = readSkillLockMap();
    const classLocks = map[className];
    return (classLocks && typeof classLocks === 'object' && !Array.isArray(classLocks)) ? classLocks : {};
  };

  const normalizeSkillForLock = (skill, fallbackTier) => {
    if (!skill || typeof skill !== 'object') return null;
    const runtimeSkill = normalizeGeneratedSkillForRuntime(skill);
    const tier = normalizeSkillTierKey(runtimeSkill.\u9636\u4F4D || fallbackTier || '\u57FA\u7840');
    if (!runtimeSkill.\u540D\u79F0) return null;
    const payload = {
      \u540D\u79F0: runtimeSkill.\u540D\u79F0,
      \u7C7B\u578B: runtimeSkill.\u7C7B\u578B || '\u4E3B\u52A8',
      \u63CF\u8FF0: runtimeSkill.\u63CF\u8FF0 || '',
      \u9636\u4F4D: tier
    };
    if (runtimeSkill.\u53EC\u5524\u7269\u540D\u79F0) payload.\u53EC\u5524\u7269\u540D\u79F0 = runtimeSkill.\u53EC\u5524\u7269\u540D\u79F0;
    if (runtimeSkill.\u7279\u6B8A\u6548\u679C !== undefined && runtimeSkill.\u7279\u6B8A\u6548\u679C !== null) {
      payload.\u7279\u6B8A\u6548\u679C = cloneJsonSafe(runtimeSkill.\u7279\u6B8A\u6548\u679C);
    }
    return payload;
  };

  const isSkillNodeLocked = (className, tierKey, skillName) => {
    if (!className || !skillName) return false;
    const tier = normalizeSkillTierKey(tierKey);
    const classLocks = getClassLockedSkillMap(className);
    return !!classLocks?.[tier]?.[skillName];
  };

  const setSkillNodeLock = (className, tierKey, skill, shouldLock) => {
    if (!className || !skill?.\u540D\u79F0) return false;
    const tier = normalizeSkillTierKey(tierKey || skill.\u9636\u4F4D || '\u57FA\u7840');
    const map = readSkillLockMap();
    if (!map[className] || typeof map[className] !== 'object') map[className] = {};
    if (!map[className][tier] || typeof map[className][tier] !== 'object') map[className][tier] = {};

    if (shouldLock) {
      const normalizedSkill = normalizeSkillForLock(skill, tier);
      if (!normalizedSkill) return false;
      map[className][tier][skill.\u540D\u79F0] = normalizedSkill;
    } else {
      if (map[className][tier]) {
        delete map[className][tier][skill.\u540D\u79F0];
        if (Object.keys(map[className][tier]).length === 0) delete map[className][tier];
      }
      if (Object.keys(map[className]).length === 0) delete map[className];
    }
    return writeSkillLockMap(map);
  };

  const buildLockedSkillsPromptPayload = (className) => {
    const classLocks = getClassLockedSkillMap(className);
    const payload = {};

    for (const [tierKey, lockedByName] of Object.entries(classLocks)) {
      if (!lockedByName || typeof lockedByName !== 'object') continue;
      const normalizedTier = normalizeSkillTierKey(tierKey);
      const promptTier = SKILL_PROMPT_TIER_MAP[normalizedTier] || normalizedTier;
      const skills = Object.values(lockedByName)
        .map(s => cloneJsonSafe(s))
        .filter(s => s && s.\u540D\u79F0);
      if (!skills.length) continue;
      payload[promptTier] = skills.map(convertInternalSkillToPromptSkill);
    }
    return Object.keys(payload).length > 0 ? payload : null;
  };

  const normalizeGeneratedSkillTree = (rawTree) => {
    const source = (rawTree && typeof rawTree === 'object' && !Array.isArray(rawTree)) ? rawTree : {};
    const normalized = {};

    for (const [tierKey, skills] of Object.entries(source)) {
      if (!Array.isArray(skills)) continue;
      const mappedTier = normalizeSkillTierKey(tierKey);

      if (mappedTier === '\u89C9\u9192') {
        skills.forEach((skill, idx) => {
          const runtimeSkill = normalizeGeneratedSkillForRuntime(skill);
          const stage = normalizeSkillTierKey(runtimeSkill?.\u9636\u4F4D);
          const finalStage = AWAKENING_STAGE_ORDER.includes(stage) ? stage : (AWAKENING_STAGE_ORDER[idx] || '\u89C9\u9192\u4E09');
          if (!Array.isArray(normalized[finalStage])) normalized[finalStage] = [];
          const copy = runtimeSkill;
          copy.\u9636\u4F4D = finalStage;
          normalized[finalStage].push(copy);
        });
        continue;
      }

      if (!Array.isArray(normalized[mappedTier])) normalized[mappedTier] = [];
      skills.forEach(skill => {
        const copy = normalizeGeneratedSkillForRuntime(skill);
        if (SKILL_CANONICAL_TIERS.includes(mappedTier)) copy.\u9636\u4F4D = mappedTier;
        normalized[mappedTier].push(copy);
      });
    }
    return normalized;
  };

  const mergeLockedSkillsIntoTier = (generatedSkills, lockedSkills) => {
    const source = Array.isArray(generatedSkills) ? generatedSkills.map(s => cloneJsonSafe(s)).filter(Boolean) : [];
    const locked = Array.isArray(lockedSkills) ? lockedSkills.map(s => cloneJsonSafe(s)).filter(s => s && s.\u540D\u79F0) : [];
    if (!locked.length) return { skills: source, reused: 0 };

    const usedIndexes = new Set();
    const merged = [];
    locked.forEach(lockedSkill => {
      let replaceIdx = source.findIndex((srcSkill, idx) => !usedIndexes.has(idx) && srcSkill?.\u7C7B\u578B === lockedSkill?.\u7C7B\u578B);
      if (replaceIdx < 0) replaceIdx = source.findIndex((_, idx) => !usedIndexes.has(idx));
      if (replaceIdx >= 0) usedIndexes.add(replaceIdx);
      merged.push(lockedSkill);
    });

    source.forEach((srcSkill, idx) => {
      if (usedIndexes.has(idx)) return;
      merged.push(srcSkill);
    });

    const targetCount = Math.max(source.length, locked.length);
    return {
      skills: merged.slice(0, targetCount),
      reused: locked.length
    };
  };

  const applyLockedSkillsToTree = (className, rawTree) => {
    const classLocks = getClassLockedSkillMap(className);
    if (!className || !Object.keys(classLocks).length) {
      return { tree: rawTree, reusedCount: 0 };
    }

    const normalizedTree = normalizeGeneratedSkillTree(rawTree);
    let reusedCount = 0;

    SKILL_CANONICAL_TIERS.forEach(tier => {
      const lockedByName = classLocks[tier];
      if (!lockedByName || typeof lockedByName !== 'object') return;
      const lockedSkills = Object.values(lockedByName);
      if (!lockedSkills.length) return;
      const merged = mergeLockedSkillsIntoTier(normalizedTree[tier] || [], lockedSkills);
      normalizedTree[tier] = merged.skills;
      reusedCount += merged.reused;
    });

    return { tree: normalizedTree, reusedCount };
  };

  const extractTopLevelJsonObjects = (text) => {
    const src = String(text || '');
    const objects = [];
    let depth = 0;
    let start = -1;
    let inString = false;
    let escaped = false;

    for (let i = 0; i < src.length; i++) {
      const ch = src[i];

      if (inString) {
        if (escaped) escaped = false;
        else if (ch === '\\') escaped = true;
        else if (ch === '"') inString = false;
        continue;
      }

      if (ch === '"') {
        inString = true;
        continue;
      }
      if (ch === '{') {
        if (depth === 0) start = i;
        depth++;
        continue;
      }
      if (ch === '}' && depth > 0) {
        depth--;
        if (depth === 0 && start >= 0) {
          objects.push(src.slice(start, i + 1));
          start = -1;
        }
      }
    }
    return objects;
  };

  const stripJsonComments = (text) => {
    const src = String(text || '');
    let out = '';
    let inString = false;
    let escaped = false;
    let lineComment = false;
    let blockComment = false;

    for (let i = 0; i < src.length; i++) {
      const ch = src[i];
      const next = src[i + 1];

      if (lineComment) {
        if (ch === '\n') {
          lineComment = false;
          out += ch;
        }
        continue;
      }
      if (blockComment) {
        if (ch === '*' && next === '/') {
          blockComment = false;
          i++;
        }
        continue;
      }
      if (inString) {
        out += ch;
        if (escaped) escaped = false;
        else if (ch === '\\') escaped = true;
        else if (ch === '"') inString = false;
        continue;
      }

      if (ch === '"') {
        inString = true;
        out += ch;
        continue;
      }
      if (ch === '/' && next === '/') {
        lineComment = true;
        i++;
        continue;
      }
      if (ch === '/' && next === '*') {
        blockComment = true;
        i++;
        continue;
      }
      out += ch;
    }

    return out;
  };

  const parseJsonLenient = (text) => {
    const raw = String(text || '').trim();
    if (!raw) return null;

    const variants = [];
    variants.push(raw);
    variants.push(stripJsonComments(raw).replace(/,\s*([}\]])/g, '$1'));

    const firstBrace = raw.indexOf('{');
    const lastBrace = raw.lastIndexOf('}');
    if (firstBrace >= 0 && lastBrace > firstBrace) {
      const sliced = raw.slice(firstBrace, lastBrace + 1);
      variants.push(sliced);
      variants.push(stripJsonComments(sliced).replace(/,\s*([}\]])/g, '$1'));
    }

    for (const v of variants) {
      try {
        return JSON.parse(v);
      } catch (e) { }
    }
    return null;
  };

  const scoreSkillTreeCandidate = (obj) => {
    const normalizedObj = normalizeGeneratedSkillTreePayload(obj);
    if (!normalizedObj || typeof normalizedObj !== 'object' || Array.isArray(normalizedObj)) return -9999;

    let score = 0;
    if (normalizedObj['\u804C\u4E1A\u540D']) score += 20;
    if (normalizedObj['\u804C\u4E1A\u63CF\u8FF0']) score += 10;
    if (normalizedObj['\u6280\u80FD\u8054\u52A8\u601D\u8DEF']) score += 8;

    const tree = normalizedObj['\u6280\u80FD\u6811'];
    if (!tree || typeof tree !== 'object' || Array.isArray(tree)) return score - 120;
    score += 60;

    let tierHit = 0;
    let skillCount = 0;
    for (const [k, v] of Object.entries(tree)) {
      if (SKILL_TREE_TIER_KEYS.has(k)) tierHit++;
      if (Array.isArray(v)) skillCount += v.length;
    }
    score += tierHit * 4;
    score += Math.min(40, skillCount);

    return score;
  };

  const pickBestSkillTreeJson = (text) => {
    const src = String(text || '');
    const candidates = [];

    const codeBlockRegex = /```(?:json|JSON)?\s*([\s\S]*?)```/g;
    let m;
    while ((m = codeBlockRegex.exec(src)) !== null) {
      const payload = String(m[1] || '').trim();
      if (payload) candidates.push({ source: 'codeblock', payload });
    }

    for (const payload of extractTopLevelJsonObjects(src)) {
      candidates.push({ source: 'brace', payload: String(payload || '').trim() });
    }

    let best = null;
    for (let i = 0; i < candidates.length; i++) {
      const candidate = candidates[i];
      const parsed = parseJsonLenient(candidate.payload);
      if (!parsed) continue;

      const normalizedParsed = normalizeGeneratedSkillTreePayload(parsed);
      const score = scoreSkillTreeCandidate(normalizedParsed);
      if (!best || score > best.score || (score === best.score && candidate.payload.length > best.raw.length)) {
        best = {
          score,
          parsed: normalizedParsed,
          raw: candidate.payload,
          source: candidate.source
        };
      }
    }

    if (!best) {
      throw new Error(`Không tìm thấy đối tượng JSON có thể phân tích trong phản hồi AI (đã quét ${candidates.length} ứng viên)`);
    }
    log.info(`[Sinh lại cây kỹ năng] Dùng ứng viên JSON source=${best.source} score=${best.score}`);
    return best.parsed;
  };

  /**
   * 将AI生成的技能树(Tier格式)转换为MVU格式(技能列表)
   */
  const convertSkillTreeToMvuFormat = (aiSkillTree, className) => {
    if (!aiSkillTree) return null;

    const TIER_KEY_MAP = {
      'Tier1': '\u57FA\u7840', 'Tier2': '\u8F6C\u804C', 'Tier3': '\u8FDB\u9636',
      'Tier4': '\u5FC5\u6740', 'Tier5': '\u5965\u4E49',
      '\u89C9\u91921': '\u89C9\u9192\u4E00', '\u89C9\u91922': '\u89C9\u9192\u4E8C', '\u89C9\u91923': '\u89C9\u9192\u4E09',
      'Cơ bản': '\u57FA\u7840', 'Nền tảng': '\u57FA\u7840',
      'Chuyển chức': '\u8F6C\u804C', 'Chuyển nghề': '\u8F6C\u804C',
      'Nâng cao': '\u8FDB\u9636', 'Tiến giai': '\u8FDB\u9636',
      'Tất sát': '\u5FC5\u6740', 'Áo nghĩa': '\u5965\u4E49',
      'Thức tỉnh': '\u89C9\u9192', 'Thức tỉnh một': '\u89C9\u9192\u4E00', 'Thức tỉnh hai': '\u89C9\u9192\u4E8C', 'Thức tỉnh ba': '\u89C9\u9192\u4E09',
      // 兼容原始数据直接使用中文阶位名
      '\u57FA\u7840': '\u57FA\u7840', '\u8F6C\u804C': '\u8F6C\u804C', '\u8FDB\u9636': '\u8FDB\u9636',
      '\u5FC5\u6740': '\u5FC5\u6740', '\u5965\u4E49': '\u5965\u4E49',
      '\u89C9\u9192\u4E00': '\u89C9\u9192\u4E00', '\u89C9\u9192\u4E8C': '\u89C9\u9192\u4E8C', '\u89C9\u9192\u4E09': '\u89C9\u9192\u4E09'
    };

    const skillList = {};

    for (const [tierKey, skills] of Object.entries(aiSkillTree)) {
      if (!Array.isArray(skills)) continue;
      const mappedTier = TIER_KEY_MAP[tierKey] || tierKey;

      for (const rawSkill of skills) {
        const skill = normalizeGeneratedSkillForRuntime(rawSkill);
        let skillTier;
        if (mappedTier === '\u89C9\u9192' || tierKey === '\u89C9\u9192') {
          // AI可能将三个觉醒技能放在一个"觉醒"数组中，需要从技能的阶位字段推断
          const normalizedStage = skill.\u9636\u4F4D ? (TIER_KEY_MAP[skill.\u9636\u4F4D] || skill.\u9636\u4F4D) : null;
          if (normalizedStage && TIER_CONFIG[normalizedStage]) {
            skillTier = normalizedStage;
          } else {
            // 没有阶位字段或无法识别，按数组中的顺序分配
            const awakeningOrder = ['\u89C9\u9192\u4E00', '\u89C9\u9192\u4E8C', '\u89C9\u9192\u4E09'];
            const idx = skills.indexOf(skill);
            skillTier = awakeningOrder[idx] || '\u89C9\u9192\u4E09';
          }
        } else {
          skillTier = mappedTier;
        }
        const tierConfig = TIER_CONFIG[skillTier] || TIER_CONFIG['\u57FA\u7840'];

        const rawEffect = skill.\u7279\u6B8A\u6548\u679C;
        let normalizedEffect = { '1': '\u65E0' };
        if (typeof rawEffect === 'string') {
          const txt = rawEffect.trim();
          normalizedEffect = { '1': txt || '\u65E0' };
        } else if (rawEffect && typeof rawEffect === 'object' && !Array.isArray(rawEffect)) {
          const effectObj = {};
          for (const [k, v] of Object.entries(rawEffect)) {
            const mk = String(k).match(/\d+/);
            if (!mk) continue;
            const lv = parseInt(mk[0], 10);
            if (!Number.isFinite(lv) || lv < 1) continue;
            const txt = String(v || '').trim();
            effectObj[String(lv)] = txt || '\u65E0';
          }
          if (Object.keys(effectObj).length > 0) {
            normalizedEffect = effectObj;
          }
        }

        skillList[skill.\u540D\u79F0] = {
          \u540D\u79F0: skill.\u540D\u79F0,
          \u7C7B\u578B: skill.\u7C7B\u578B || '\u4E3B\u52A8',
          \u9636\u4F4D: skillTier,
          \u63CF\u8FF0: skill.\u63CF\u8FF0 || '',
          \u53EC\u5524\u7269\u540D\u79F0: skill.\u53EC\u5524\u7269\u540D\u79F0 || '',
          \u7279\u6B8A\u6548\u679C: normalizedEffect,
          \u4E60\u5F97\u7B49\u7EA7: tierConfig.\u4E60\u5F97\u7B49\u7EA7,
          \u7B49\u7EA7\u4E0A\u9650: tierConfig.\u7B49\u7EA7\u4E0A\u9650,
          SP\u6D88\u8017: tierConfig.SP\u6D88\u8017,
          \u51B7\u5374: 0,
          \u4F24\u5BB3\u500D\u7387: 0,
          \u5F53\u524D\u7B49\u7EA7: 0,
          \u662F\u5426\u88C5\u5907: false
        };
      }
    }

    return {
      \u6280\u80FD\u5217\u8868: skillList,
      \u603BSP: 0,
      \u5DF2\u4F7F\u7528SP: 0
    };
  };

  /**
   * 生成技能树 - 仅调用AI生成并返回预览数据，不直接替换
   * @returns {{ parsed: object, mvuSkillTree: object, className: string }}
   */
  const OPENING_NEGATIVE_TRAIT_NAMES = new Set([
    'Miệng Quạ Đen', 'Nhút Nhát', 'Nghiện Cờ Bạc', 'Cuồng Đồ Ngọt', 'Mù Mặt', 'Mềm Lòng', 'Ám Ảnh Sưu Tầm', 'Bộ Người Tuyết', 'Đầu Bình',
    '\u4E4C\u9E26\u5634', '\u80C6\u5C0F', '\u55DC\u8D4C\u6210\u6027', '\u751C\u98DF\u63A7', '\u8138\u76F2', '\u5FC3\u8F6F', '\u6536\u85CF\u7656', '\u96EA\u4EBA\u5957', '\u7F50\u5B50\u5934'
  ]);

  const extractOpeningPresetSkillTree = (payload) => {
    const config = payload?.preset?.data || payload?.data || payload;
    const skillTree = config?.skillTree;
    if (!skillTree || typeof skillTree !== 'object' || Array.isArray(skillTree)) {
      throw new Error('Không tìm thấy cây kỹ năng trong preset');
    }
    const skillCount = Object.values(skillTree).filter(Array.isArray).reduce((sum, skills) => sum + skills.length, 0);
    if (!skillCount) throw new Error('Cây kỹ năng trong preset bị rỗng');
    return {
      skillTree,
      className: String(config.skillTreeForClass || config.class || '').trim(),
      skillCount
    };
  };

  const convertMvuSkillTreeToOpeningFormat = (mvuSkillTree) => {
    const tierMap = { '\u57FA\u7840': 'Tier1', '\u8F6C\u804C': 'Tier2', '\u8FDB\u9636': 'Tier3', '\u5FC5\u6740': 'Tier4', '\u5965\u4E49': 'Tier5' };
    const result = { Tier1: [], Tier2: [], Tier3: [], Tier4: [], Tier5: [], '\u89C9\u9192': [] };
    Object.entries(mvuSkillTree?.\u6280\u80FD\u5217\u8868 || {}).forEach(([skillKey, skill]) => {
      const skillName = skill?.\u540D\u79F0 || skill?.\u6280\u80FD\u540D || skillKey;
      if (!skill || !skillName) return;
      const tier = normalizeSkillTierKey(skill.\u9636\u4F4D || '\u57FA\u7840');
      const targetTier = tierMap[tier] || (tier.startsWith('\u89C9\u9192') ? '\u89C9\u9192' : null);
      if (!targetTier) return;
      const exportedSkill = { '\u540D\u79F0': skillName, '\u7C7B\u578B': skill.\u7C7B\u578B || '\u4E3B\u52A8', '\u63CF\u8FF0': skill.\u63CF\u8FF0 || '' };
      if (skill.\u53EC\u5524\u7269\u540D\u79F0) exportedSkill.\u53EC\u5524\u7269\u540D\u79F0 = skill.\u53EC\u5524\u7269\u540D\u79F0;
      if (skill.\u7279\u6B8A\u6548\u679C !== undefined) exportedSkill.\u7279\u6B8A\u6548\u679C = cloneJsonSafe(skill.\u7279\u6B8A\u6548\u679C);
      if (targetTier === '\u89C9\u9192') exportedSkill.\u9636\u4F4D = tier;
      result[targetTier].push(exportedSkill);
    });
    return result;
  };

  const buildOpeningPresetExport = (data) => {
    const \u4EBA\u7269 = data?.\u4EBA\u7269 || {};
    const className = String(\u4EBA\u7269.\u804C\u4E1A || 'Nghề tự chỉnh').trim() || 'Nghề tự chỉnh';
    const positive = [];
    const negativeNames = [];
    let discardedTraits = 0;

    Object.entries(\u4EBA\u7269.\u7279\u8D28 || {}).forEach(([name, value]) => {
      const primary = getTraitPrimaryTag(getTraitTags(value));
      const effect = typeof value === 'string' ? value : (value?.\u63CF\u8FF0 || '');
      if (primary === '\u8D1F\u9762' || primary === 'Tiêu cực') {
        if (negativeNames.length < 3 && OPENING_NEGATIVE_TRAIT_NAMES.has(name)) negativeNames.push(name);
        else discardedTraits++;
      } else if (positive.length < 3) {
        positive.push({ name, effect, expertise: primary === '\u751F\u6D3B\u6280\u80FD' || primary === 'Kỹ năng sinh hoạt' });
      } else {
        discardedTraits++;
      }
    });

    const config = {
      name: \u4EBA\u7269.\u540D\u79F0 || 'Nhà Mạo Hiểm',
      race: 'Nhân Loại Chủng',
      identity: null,
      attributes: { strength: 15, dexterity: 15, constitution: 15, intelligence: 8, wisdom: 8, charisma: 8 },
      backstory: \u4EBA\u7269.\u80CC\u666F\u8BBE\u5B9A || '',
      class: className,
      selectedBaseClass: 'Nghề tự chỉnh',
      customClassName: className,
      customClassStyle: '',
      customClassWeapon: '',
      customClassCombatStyle: '',
      skillTree: convertMvuSkillTreeToOpeningFormat(\u4EBA\u7269.\u6280\u80FD\u6811),
      skillTreeForClass: className,
      lockedSkillMap: {},
      skillFlavorInput: '',
      teammates: [],
      selectedTraits: negativeNames,
      customTraits: positive.filter(t => !t.expertise).map(({ name, effect }) => ({ name, effect })),
      customExpertise: positive.filter(t => t.expertise).map(({ name, effect }) => ({ name, effect })),
      starterShopSelection: [],
      selectedWorldview: 'corridor',
      selectedOpening: '',
      customOpeningText: ''
    };
    const now = Date.now();
    return {
      discardedTraits,
      exportData: {
        exportedAt: new Date(now).toISOString(),
        version: '1.0',
        preset: {
          id: String(now),
          name: `${config.name}-${className}`,
          timestamp: now,
          createdAt: now,
          updatedAt: now,
          data: config
        }
      }
    };
  };

  const downloadJsonFile = (payload, fileName) => {
    const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = fileName;
    document.body.appendChild(link);
    link.click();
    link.remove();
    URL.revokeObjectURL(url);
  };

  const generateSkillTreePreview = async (className, combatStyle, weapon, classStyle, flavor, usePresetAndWorldbook = false) => {
    // 获取目标窗口 (兼容 iframe 和直接打开，与开局.html一致)
    let targetWindow = window;
    if (window.parent && window.parent !== window) {
      try {
        if (window.parent.TavernHelper) targetWindow = window.parent;
      } catch (e) { }
    }

    // 构造提示词
    let prompt = `${SKILL_REGEN_PROMPT}\n\nHãy sinh cây kỹ năng cho nghề【${className}】, xuất nghiêm theo định dạng JSON ở trên. Không thêm giải thích thừa ngoài JSON.`;

    let customInfo = `\n\n【Thiết lập nghề tự định nghĩa】\nTên nghề: ${className}`;
    if (combatStyle) customInfo += `\nPhong cách chiến đấu: ${combatStyle}`;
    if (weapon) customInfo += `\nVũ khí/môi giới chính: ${weapon}`;
    if (classStyle) customInfo += `\nMô tả đặc sắc nghề: ${classStyle}`;
    customInfo += `\n\nHãy dựa trên thiết lập trên để thiết kế sáng tạo một cây kỹ năng phù hợp đặc sắc nghề. Tên kỹ năng và hiệu ứng phải khớp chủ đề nghề.`;
    prompt += customInfo;

    if (flavor && flavor.trim()) {
      prompt += `\n\n【Yêu cầu phong cách bổ sung】${flavor.trim()}`;
    }

    const lockedSkillsPayload = buildLockedSkillsPromptPayload(className);
    if (lockedSkillsPayload) {
      const lockedSkillsJson = JSON.stringify({
        'Nghề nghiệp': className,
        'Kỹ năng đã chỉ định': lockedSkillsPayload
      }, null, 2);
      prompt += `\n\n【Kỹ năng đã chỉ định (bắt buộc dùng lại)】
Các kỹ năng trong JSON dưới đây là kỹ năng đã khóa/chỉ định. Khi sinh cây kỹ năng mới, phải dùng lại các kỹ năng này ở đúng cấp bậc tương ứng.
Quy tắc:
1. Trong cấp bậc tương ứng, kỹ năng đã chỉ định phải được giữ lại, ưu tiên dùng lại Tên/Loại/Mô tả/Hiệu ứng đặc biệt và nội dung liên quan.
2. Nếu số kỹ năng của cấp bậc đó còn thiếu, tự bổ sung kỹ năng mới trong cùng cấp bậc cho đủ số lượng theo quy chuẩn.
3. Kỹ năng chưa khóa có thể sinh lại, nhưng không được xóa hoặc thay thế kỹ năng đã chỉ định.
\`\`\`json
${lockedSkillsJson}
\`\`\``;
    }

    // 调用API
    let resultText = '';

    if (usePresetAndWorldbook) {
      if (targetWindow.TavernHelper && targetWindow.TavernHelper.generate) {
        log.info('[Sinh lại cây kỹ năng] Chế độ phá giới hạn: dùng TavernHelper.generate');
        resultText = await targetWindow.TavernHelper.generate({
          user_input: prompt,
          should_stream: true,
          max_chat_history: 0
        });
      } else {
        throw new Error('API TavernHelper.generate không khả dụng, hãy bảo đảm đang chạy trong môi trường SillyTavern');
      }
    } else if (targetWindow.TavernHelper && targetWindow.TavernHelper.generateRaw) {
      log.info('[Sinh lại cây kỹ năng] Chế độ tiêu chuẩn: dùng TavernHelper.generateRaw');
      const requestParams = {
        user_input: prompt,
        should_stream: true,
        ordered_prompts: ['user_input'],
        max_chat_history: 0,
        overrides: {
          world_info_before: '',
          persona_description: '',
          char_description: '',
          char_personality: '',
          scenario: '',
          world_info_after: '',
          dialogue_examples: '',
          chat_history: {
            with_depth_entries: false,
            author_note: '',
            prompts: []
          }
        }
      };
      resultText = await targetWindow.TavernHelper.generateRaw(requestParams);
    } else {
      throw new Error('API TavernHelper.generateRaw không khả dụng, hãy bảo đảm phiên bản SillyTavern hỗ trợ giao diện generateRaw');
    }

    if (!resultText) throw new Error('Sinh nội dung quá thời gian hoặc không có phản hồi');

    // 解析JSON
    const parsed = pickBestSkillTreeJson(resultText);
    if (!parsed['\u6280\u80FD\u6811']) throw new Error("Cấu trúc JSON không đúng quy chuẩn: thiếu trường 'Cây kỹ năng'");
    const mergedTree = applyLockedSkillsToTree(className, parsed['\u6280\u80FD\u6811']);
    parsed['\u6280\u80FD\u6811'] = mergedTree.tree;
    if (mergedTree.reusedCount > 0) {
      log.info(`[Sinh lại cây kỹ năng] Đã dùng lại ${mergedTree.reusedCount} kỹ năng đã khóa`);
    }

    // 转换为MVU格式
    const mvuSkillTree = convertSkillTreeToMvuFormat(parsed['\u6280\u80FD\u6811'], className);
    if (!mvuSkillTree) throw new Error('Chuyển đổi cây kỹ năng thất bại');

    return { parsed, mvuSkillTree, className };
  };

  /**
   * 应用技能树 - 将预览的技能树实际替换到MVU数据中
   * @param {object} mvuSkillTree - 已转换的MVU格式技能树
   */
  const applySkillTree = async (mvuSkillTree, options = {}) => {
    const data = fetchLatestMvuData();
    const charLevel = data?.\u4EBA\u7269?.\u7B49\u7EA7 || 1;
    const \u4EBA\u7269 = data?.\u4EBA\u7269;

    if (!\u4EBA\u7269) throw new Error('Không tồn tại dữ liệu nhân vật');

    // 先卸下所有已装备的技能，并全额返还SP（与洗点操作一致）
    const oldSkillTree = \u4EBA\u7269.\u6280\u80FD\u6811;
    let inheritedTotalSP = 0;
    if (oldSkillTree) {
      inheritedTotalSP = oldSkillTree.\u603BSP || 0;
      if (oldSkillTree.\u6280\u80FD\u5217\u8868) {
        Object.entries(oldSkillTree.\u6280\u80FD\u5217\u8868).forEach(([name, skill]) => {
          if (skill.\u662F\u5426\u88C5\u5907) {
            unequipSkillFromSlot(name, oldSkillTree, \u4EBA\u7269);
          }
        });
        // 重置所有技能点，全额返还SP
        const resetResult = resetAllSkills(oldSkillTree, charLevel);
        log.info(`[Thay cây kỹ năng] Đã hoàn trả SP từ cây kỹ năng cũ: ${resetResult.refundedSP} SP, tổng SP: ${inheritedTotalSP}`);
      }
    }

    // 清空技能槽（确保干净）
    \u4EBA\u7269.\u4E3B\u52A8\u6280\u80FD\u69FD = {};
    \u4EBA\u7269.\u89C9\u9192\u6280\u80FD\u69FD = {};
    \u4EBA\u7269.\u8FDE\u643A\u5965\u4E49\u69FD = {};

    // 将旧技能树的总SP继承到新技能树（已使用SP从0开始，因为新技能全部从头学习）
    mvuSkillTree.\u603BSP = inheritedTotalSP;
    mvuSkillTree.\u5DF2\u4F7F\u7528SP = 0;

    // 保存新技能树
    \u4EBA\u7269.\u6280\u80FD\u6811 = mvuSkillTree;

    // 自动学习已解锁技能并装备
    autoLearnAndEquipSkills(mvuSkillTree, charLevel, \u4EBA\u7269, data);

    // 保存到MVU
    const saved = await updateMvuSkillTree(mvuSkillTree, \u4EBA\u7269, options);
    if (!saved) throw new Error('Lưu cây kỹ năng thất bại');
  };

  /**
   * 渲染技能树预览面板的树状结构
   * @param {object} mvuSkillTree - MVU格式技能树
   * @param {string} containerId - 容器元素ID
   */
  const renderSkillTreePreview = (mvuSkillTree, containerId) => {
    const { $ } = getCore();
    const $container = $(`#${containerId}`);
    $container.empty().addClass('skill-tree-layout');

    const skillList = mvuSkillTree.\u6280\u80FD\u5217\u8868 || {};

    // 按阶位分组
    const groupedSkills = {};
    Object.values(skillList).forEach(skill => {
      const tier = skill.\u9636\u4F4D || '\u57FA\u7840';
      if (!groupedSkills[tier]) groupedSkills[tier] = [];
      groupedSkills[tier].push(skill);
    });

    const tierOrder = ['\u57FA\u7840', '\u8F6C\u804C', '\u8FDB\u9636', '\u5FC5\u6740', '\u5965\u4E49', '\u89C9\u9192\u4E00', '\u89C9\u9192\u4E8C', '\u89C9\u9192\u4E09'];

    tierOrder.forEach((tier, index) => {
      const skills = groupedSkills[tier];
      if (!skills || skills.length === 0) return;

      const tierName = TIER_NAME_MAP[tier] || tier;
      const isAwakening = tier.includes('\u89C9\u9192');

      const skillNodes = skills.map(skill => {
        const shapeClass = isAwakening ? 'node-awakening' : 'node-standard';
        const skillIconSvg = getSkillIcon(skill.\u7C7B\u578B, skill.\u9636\u4F4D);
        const skillDisplayName = translateStatusBarRuntimeText(skill.\u540D\u79F0);
        const displayName = skillDisplayName.length > 4 ? skillDisplayName.substring(0, 4) + '...' : skillDisplayName;

        return `
          <div class="skill-node not-learned ${shapeClass}" data-preview-skill="${skill.\u540D\u79F0}" style="cursor:default;">
            <div class="node-icon">${skillIconSvg}</div>
            <div class="node-name">${displayName}</div>
            <div class="skill-tooltip">${skillDisplayName}<br><span style="font-size:0.65rem;color:#b2bec3;">${translateStatusBarRuntimeText(skill.\u7C7B\u578B)} · ${translateStatusBarRuntimeText(tierName)}</span>${skill.\u63CF\u8FF0 ? '<br><span style="font-size:0.65rem;color:#dfe6e9;">' + translateStatusBarRuntimeText(skill.\u63CF\u8FF0) + '</span>' : ''}</div>
          </div>
        `;
      }).join('');

      let connectorHtml = '';
      if (index > 0) {
        connectorHtml = `<div class="tier-connector"></div>`;
      }

      $container.append(`
        <div class="tree-row-wrapper">
          ${connectorHtml}
          <div class="tier-label">${translateStatusBarRuntimeText(tierName)}</div>
          <div class="tier-row" style="align-items: center;">
            ${skillNodes}
          </div>
        </div>
      `);
    });
  };

  /**
   * GameIcons - 内联 SVG 图标生成器
   * 使用方式: GameIcons.icon('weapon') 或 GameIcons.icon('weapon', 'extra-class')
   */
  const GameIcons = {
    /**
     * 生成内联 SVG 图标 HTML
     * @param {string} name - 图标名称 (如 'weapon', 'chest')
     * @param {string} extraClass - 额外的 CSS 类名
     * @returns {string} - SVG HTML 字符串
     */
    icon: function (name, extraClass = '') {
      const pathData = SVG_PATHS[name] || DEFAULT_SVG_PATH;
      const isEmpty = !SVG_PATHS[name];
      const classes = ['game-icon-svg', extraClass].filter(Boolean).join(' ');

      // 如果路径为空，使用占位符样式
      const fillColor = isEmpty ? 'currentColor' : 'currentColor';
      const opacity = isEmpty ? '0.3' : '1';

      return `<svg class="${classes}" viewBox="0 0 512 512" xmlns="http://www.w3.org/2000/svg" aria-hidden="true" style="opacity:${opacity}"><path fill="${fillColor}" d="${pathData}"/></svg>`;
    },

    /**
     * 检查图标是否已配置 SVG 路径
     * @param {string} name - 图标名称
     * @returns {boolean}
     */
    hasIcon: function (name) {
      return !!SVG_PATHS[name];
    },

    /**
     * 获取所有已配置的图标列表
     * @returns {string[]}
     */
    getConfiguredIcons: function () {
      return Object.keys(SVG_PATHS).filter(k => SVG_PATHS[k]);
    },

    /**
     * 获取所有未配置的图标列表 (用于调试)
     * @returns {string[]}
     */
    getMissingIcons: function () {
      return Object.keys(SVG_PATHS).filter(k => !SVG_PATHS[k]);
    }
  };

  // ==================== MVU系统状态管理 ====================
  const mvuState = {
    ready: false,
    mvu: null,

    // 检查MVU系统是否可用
    check: () => {
      const win = getCore().window;

      if (typeof win.Mvu === 'undefined') {
        mvuState.ready = false;
        mvuState.mvu = null;
        return false;
      }

      if (typeof win.Mvu.getMvuData !== 'function' ||
        typeof win.Mvu.replaceMvuData !== 'function') {
        mvuState.ready = false;
        mvuState.mvu = null;
        return false;
      }

      mvuState.ready = true;
      mvuState.mvu = win.Mvu;
      return true;
    }
  };

  /**
   * 显示提示
   */
  const showToast = (type, message, duration = 2200) => {
    const { $ } = getCore();
    message = translateStatusBarRuntimeText(message);
    const $panel = $(`#${SCRIPT_ID}-panel`);
    if (!$panel.length) { log[type === 'error' ? 'error' : 'info'](message); return; }
    const icons = { success: 'ri-check-line', error: 'ri-close-circle-line', warning: 'ri-error-warning-line', info: 'ri-information-line' };
    const icon = icons[type] || icons.info;
    const $t = $(`<div class="rpg-toast rpg-toast-${type}"><i class="${icon}"></i><span>${message}</span></div>`);
    $panel.append($t);
    requestAnimationFrame(() => $t.addClass('show'));
    setTimeout(() => { $t.removeClass('show'); setTimeout(() => $t.remove(), 300); }, duration);
  };

  /**
   * 战斗中锁定操作时统一提示
   * @param {string} message - 提示文案
   * @returns {boolean} true 表示当前已被战斗状态拦截
   */
  const blockActionInBattle = (message) => {
    if (!isInBattle()) return false;
    showToast('warning', message);
    return true;
  };

  /**
   * 通用自定义确认弹窗（挂载到 panel 层）
   * @param {string} msg - 支持 HTML
   * @param {Function} onConfirm - 点击确定后的回调
   */
  const showPanelConfirm = (msg, onConfirm) => {
    const { $ } = getCore();
    msg = translateStatusBarRuntimeText(msg);
    $(`#${SCRIPT_ID}-panel > .rpg-confirm-overlay`).remove();
    const html = `
      <div class="rpg-confirm-overlay">
        <div class="rpg-confirm-box">
          <div class="rpg-confirm-msg">${msg}</div>
          <div class="rpg-confirm-btns">
            <button class="rpg-confirm-no">Hủy</button>
            <button class="rpg-confirm-yes">Xác nhận</button>
          </div>
        </div>
      </div>`;
    $(`#${SCRIPT_ID}-panel`).append(html);
    const $overlay = $(`#${SCRIPT_ID}-panel > .rpg-confirm-overlay`);
    $overlay.on('click', function (e) { if (e.target === this) $(this).remove(); });
    $overlay.find('.rpg-confirm-no').on('click', () => $overlay.remove());
    $overlay.find('.rpg-confirm-yes').on('click', () => { $overlay.remove(); onConfirm(); });
  };

  const savePosition = (left, top) => {
    try { localStorage.setItem(STORAGE_KEY, JSON.stringify({ left, top })); } catch (e) { }
  };

  const loadPosition = () => {
    try {
      const saved = localStorage.getItem(STORAGE_KEY);
      if (saved) return JSON.parse(saved);
    } catch (e) { }
    return null;
  };

  const readThemeFromNode = (node) => {
    if (!node || typeof node.getAttribute !== "function") return "";
    return String(node.getAttribute("data-theme") || "").trim();
  };

  const resolveThemeFromContext = () => {
    try {
      if (window.parent && window.parent !== window) {
        const parentDoc = window.parent.document;
        const parentTheme = readThemeFromNode(parentDoc.body) || readThemeFromNode(parentDoc.documentElement);
        if (VALID_THEMES.has(parentTheme)) return parentTheme;
      }
    } catch (e) { }

    try {
      const storedTheme = String(localStorage.getItem("kivotos-theme") || localStorage.getItem("theme") || "").trim();
      if (VALID_THEMES.has(storedTheme)) return storedTheme;
    } catch (e) { }

    const ownTheme = readThemeFromNode(document.body) || readThemeFromNode(document.documentElement);
    if (VALID_THEMES.has(ownTheme)) return ownTheme;

    return "warm-white";
  };

  const applyPanelTheme = (theme) => {
    const normalizedTheme = VALID_THEMES.has(theme) ? theme : "warm-white";
    const appearance = THEME_APPEARANCE[normalizedTheme] || THEME_APPEARANCE["warm-white"];
    const panelEl = getPanelDocument().getElementById(`${SCRIPT_ID}-panel`);
    const appFrameEl = panelEl?.querySelector(`#${SCRIPT_ID}-app-frame`);
    if (panelEl) {
      panelEl.setAttribute("data-theme", normalizedTheme);
      panelEl.style.setProperty("--status-card-brightness", appearance.brightness);
      panelEl.style.setProperty("--status-card-saturation", appearance.saturation);
      panelEl.style.colorScheme = DARK_THEMES.has(normalizedTheme) ? "dark" : "light";
    }
    if (appFrameEl) {
      appFrameEl.setAttribute("data-theme", normalizedTheme);
      appFrameEl.style.setProperty(
        "filter",
        DARK_THEMES.has(normalizedTheme)
          ? `brightness(${appearance.brightness}) saturate(${appearance.saturation})`
          : "none",
        "important"
      );
    }
    _syncedTheme = normalizedTheme;
  };

  const syncPanelTheme = () => {
    const nextTheme = resolveThemeFromContext();
    if (nextTheme !== _syncedTheme) applyPanelTheme(nextTheme);
  };

  const observeThemeNode = (node) => {
    if (!node || typeof MutationObserver === "undefined") return;
    try {
      const observer = new MutationObserver(() => syncPanelTheme());
      observer.observe(node, { attributes: true, attributeFilter: ["data-theme"] });
      _cleanupRefs.observers.push(observer);
    } catch (e) { }
  };

  const bindThemeSync = () => {
    syncPanelTheme();

    observeThemeNode(document.body);
    observeThemeNode(document.documentElement);

    try {
      if (window.parent && window.parent !== window) {
        observeThemeNode(window.parent.document.body);
        observeThemeNode(window.parent.document.documentElement);
      }
    } catch (e) { }

    const onStorage = (event) => {
      if (!event || event.key === null || event.key === "kivotos-theme" || event.key === "theme") {
        syncPanelTheme();
      }
    };
    window.addEventListener("storage", onStorage);
    _cleanupRefs.docEvents.push({ target: window, event: "storage", handler: onStorage });

    const onMessage = (event) => {
      const data = event && event.data;
      if (data && data.type === "kivotos-theme-change" && VALID_THEMES.has(data.theme)) {
        applyPanelTheme(data.theme);
      }
    };
    window.addEventListener("message", onMessage);
    _cleanupRefs.docEvents.push({ target: window, event: "message", handler: onMessage });

    const timerId = setInterval(syncPanelTheme, 1000);
    _cleanupRefs.intervals.push(timerId);
  };

  // 顶部壁纸兜底图：和默认背景走同一份配置
  const HEADER_BG_URL = getStatusBarBackgroundUrl();

  // 检测并加载header背景图片
  const loadHeaderBackground = () => {
    const { $ } = getCore();
    const $header = $(`#${SCRIPT_ID}-panel header`);
    if (!$header.length) return;

    // 检查当前是否已有背景图片加载成功
    const currentBg = $header.css('background-image');
    if (currentBg && currentBg !== 'none' && currentBg.includes(HEADER_BG_URL)) {
      // 已经设置了，检测图片是否真的加载成功
      const img = new Image();
      img.onload = () => {
        log.debug('Ảnh nền đã tải');
      };
      img.onerror = () => {
        log.debug('Tải ảnh nền thất bại, đang thử lại...');
        retryLoadBackground($header);
      };
      img.src = HEADER_BG_URL;
    } else {
      retryLoadBackground($header);
    }
  };

  // 重试加载背景图片
  const retryLoadBackground = ($header) => {
    const img = new Image();
    img.onload = () => {
      // 加上时间戳强制刷新
      $header.css('background-image', `url('${HEADER_BG_URL}?t=${Date.now()}')`);
      log.info('Tải lại ảnh nền thành công');
    };
    img.onerror = () => {
      log.error('Tải ảnh nền thất bại');
    };
    img.src = HEADER_BG_URL + '?t=' + Date.now();
  };

  const syncStatusPanelViewport = (panel) => {
    if (!panel) return;
    const view = panel.ownerDocument.defaultView;
    const viewport = view.visualViewport;
    const width = viewport?.width || view.innerWidth;
    const height = viewport?.height || view.innerHeight;
    const isPhone = view.matchMedia('(pointer: coarse)').matches && Math.min(view.screen.width, view.screen.height) < 600;
    const fitViewport = panel.classList.contains('visible') && (width < 600 || isPhone);
    panel.toggleAttribute('data-fit-viewport', fitViewport);

    if (!fitViewport) {
      if (panel.hasAttribute('popover')) {
        try { panel.hidePopover(); } catch (_) {}
        panel.removeAttribute('popover');
      }
      return;
    }

    const { style } = panel;
    const x = viewport?.offsetLeft || 0;
    const y = viewport?.offsetTop || 0;
    style.setProperty('--status-viewport-width', `${width}px`);
    style.setProperty('--status-viewport-height', `${height}px`);

    if (typeof panel.showPopover === 'function') {
      if (!panel.hasAttribute('popover')) panel.setAttribute('popover', 'manual');
      try { if (!panel.matches(':popover-open')) panel.showPopover(); } catch (_) {}
      style.setProperty('--status-viewport-x', `${x}px`);
      style.setProperty('--status-viewport-y', `${y}px`);
    } else {
      style.setProperty('--status-viewport-x', '0px');
      style.setProperty('--status-viewport-y', '0px');
      const origin = panel.getBoundingClientRect();
      style.setProperty('--status-viewport-x', `${x - origin.left}px`);
      style.setProperty('--status-viewport-y', `${y - origin.top}px`);
    }
  };

  const state = {
    current: "collapsed",
    setState: (newState) => {
      const { $ } = getCore();
      const panel = $(`#${SCRIPT_ID}-panel`);
      if (newState === "expanded") {
        syncPanelTheme();
        panel.addClass("visible");
        syncStatusPanelViewport(panel[0]);
        state.current = "expanded";
        try {
          refreshStatusBar();
        } catch (error) {
          log.warn("Làm mới dữ liệu khi mở bảng thất bại", error);
        }
        loadHeaderBackground();
      } else {
        panel.removeClass("visible");
        syncStatusPanelViewport(panel[0]);
        state.current = "collapsed";
      }
    },
    toggle: () => { state.setState(state.current === "collapsed" ? "expanded" : "collapsed"); }
  };

  // 清理/卸载功能
  const cleanup = () => {
    if (disposed) return;
    disposed = true;
    const { $ } = getCore();
    log.info("Bắt đầu dọn dẹp...");

    // 清理所有 setInterval / setTimeout（描边动画等）
    _cleanupRefs.intervals.forEach(id => clearInterval(id));
    _cleanupRefs.intervals.length = 0;

    // 断开所有 MutationObserver
    _cleanupRefs.observers.forEach(obs => { try { obs.disconnect(); } catch (e) { } });
    _cleanupRefs.observers.length = 0;

    // 移除注册在 document / parentDoc 上的事件监听
    _cleanupRefs.docEvents.forEach(({ target, event, handler, options }) => {
      try { target.removeEventListener(event, handler, options); } catch (e) { }
    });
    _cleanupRefs.docEvents.length = 0;

    // 移除 jQuery 委托事件
    try { $(getPanelDocument()).off('mouseenter.rpgStatusBar', `#${SCRIPT_ID}-panel .buff-icon-item`); } catch (e) { }

    // 取消 mvu_data_updated 事件监听
    if (typeof _cleanupRefs.eventSourceOff === 'function') {
      try { _cleanupRefs.eventSourceOff(); } catch (e) { }
      _cleanupRefs.eventSourceOff = null;
    }

    // 移除DOM元素
    $(`#${SCRIPT_ID}-toggle`).remove();
    $(`#${SCRIPT_ID}-panel`).remove();
    $(`#${SCRIPT_ID}-styles`).remove();

    // 清理全局引用
    for (const [key, value] of hostApi) {
      if (mountedWindow && mountedWindow[key] === value) delete mountedWindow[key];
      if (window[key] === value) delete window[key];
    }
    hostApi.clear();

    // 重置标记位
    _cleanupRefs.setStateWrapped = false;
    _panelTabState.currentTabIndex = 0;
    _panelTabState.scrollPositions = {};

    log.info("Dọn dẹp hoàn tất");
  };

  // 暴露清理方法到全局
  window[SCRIPT_ID + "_cleanup"] = cleanup;

  // ==================== Fusion Card 弹窗系统 (popup_final风格) ====================

  // 品质颜色映射 - 直接使用颜色值
  const qualityColorMap = {
    '\u666E\u901A': '#2D3436',
    '\u7CBE\u826F': '#0047AB',
    '\u7A00\u6709': '#9b59b6',
    '\u5353\u8D8A': '#e84393',
    '\u4F20\u8BF4': '#e67e22',
    '\u53F2\u8BD7': '#C9A227',
    '\u795E\u8BDD': 'linear-gradient(to right, #e8198b, #f1c40f)'
  };

  // 获取品质颜色
  const getQualityColor = (quality) => qualityColorMap[normalizeQualityName(quality)] || qualityColorMap['\u666E\u901A'];

  // 兼容新旧数据：标签可能不存在、为空、或被写成非数组
  const normalizeItemEquipTags = (rawTags) => {
    if (Array.isArray(rawTags)) {
      const normalized = rawTags
        .map(tag => (tag == null ? '' : String(tag).trim()))
        .filter(Boolean);
      return [...new Set(normalized)];
    }
    if (typeof rawTags === 'string') {
      const tag = rawTags.trim();
      return tag ? [tag] : [];
    }
    return [];
  };

  const renderFusionTagsSection = (rawTags) => {
    const tags = normalizeItemEquipTags(rawTags).map(tag => (tag === '\u91CE\u72D7\u5361\u7EC4' || tag === 'Bộ bài Chó Hoang') ? 'Sổ Bài Định Mệnh' : tag);
    if (!tags.length) return '';
    const tagsHtml = tags
      .map(tag => `<span class="f-tag-chip">${escapeFusionText(translateStatusBarRuntimeText(tag))}</span>`)
      .join('');
    return `
      <div class="f-section-title"><i class="ri-price-tag-3-line"></i> Nhãn</div>
      <div class="f-tag-chips-box">${tagsHtml}</div>
    `;
  };

  /**
   * 获取品级显示样式
   * @param {number} grade - 品级值 (-10 到 10)
   * @returns {object} - { text, className }
   */
  const getGradeDisplay = (grade) => {
    if (grade === 10) {
      // +10 特殊处理，用史诗橙色
      return { text: '+10', className: 'grade-legendary' };
    } else if (grade > 0) {
      return { text: `+${grade}`, className: 'grade-positive' };
    } else if (grade < 0) {
      return { text: `${grade}`, className: 'grade-negative' };
    } else {
      return { text: '0', className: 'grade-neutral' };
    }
  };

  /**
   * 计算武器基础面板伤害范围
   * @param {string} damageDice - 伤害骰 (如 "1d6", "2d8")
   * @param {number} levelCoef - 等级系数
   * @param {number} fixedDmg - 固定伤害
   * @returns {string} - 伤害范围 (如 "5-11")
   */
  const calculateDamageRange = (damageDice, levelCoef, fixedDmg) => {
    const diceMatch = damageDice.match(/(\d+)d(\d+)/);
    if (!diceMatch) return `${fixedDmg}`;

    const diceCount = parseInt(diceMatch[1]);
    const diceFaces = parseInt(diceMatch[2]);

    const minDmg = levelCoef * diceCount * 1 + fixedDmg;
    const maxDmg = levelCoef * diceCount * diceFaces + fixedDmg;

    return `${minDmg}-${maxDmg}`;
  };

  /**
   * 显示 Fusion Card 风格弹窗
   * @param {string} type - 弹窗类型: 'status' | 'weapon' | 'armor' | 'accessory' | 'item'
   * @param {string} slotName - 槽位名称 (如 "武器", "上衣", "项链")
   * @param {object} data - 详情数据
   */
  const showDetailPopup = (type, slotName, data) => {
    const { $ } = getCore();

    // 移除已存在的弹窗
    $(`#${SCRIPT_ID}-popup`).remove();

    let content = '';
    let headerHtml = '';

    if (type === 'status') {
      // 状态效果：简化 header，只显示名称和类型
      const isDebuff = data.\u7C7B\u578B === 'DEBUFF';
      const typeColor = isDebuff ? '#e94560' : '#27ae60';
      content = buildFusionStatusContent(data);
      headerHtml = `
        <div class="f-header">
          <div class="f-meta-row">
            <span class="f-quality" style="background: none; -webkit-background-clip: unset; -webkit-text-fill-color: ${typeColor}; color: ${typeColor}">${translateStatusBarRuntimeText(data.\u7C7B\u578B || 'BUFF')}</span>
            <span class="f-type">// Hiệu ứng trạng thái</span>
          </div>
          <div class="f-title-row">
            <span class="f-name">${slotName}</span>
          </div>
        </div>
      `;
    } else if (type === 'skill') {
      // 技能
      const tier = data.\u9636\u4F4D || '\u57FA\u7840';
      const typeStr = data.\u7C7B\u578B || '\u6280\u80FD';
      content = buildFusionSkillContent(data, slotName);

      headerHtml = `
        <div class="f-header">
          <div class="f-meta-row">
            <span class="f-quality">${translateStatusBarRuntimeText(tier)}</span>
            <span class="f-type">// ${translateStatusBarRuntimeText(typeStr)}</span>
          </div>
          <div class="f-title-row">
            <span class="f-name">${slotName}</span>
          </div>
        </div>
      `;
    } else {
      // 装备/物品：完整 header
      const quality = normalizeQualityName(data.\u54C1\u8D28 || '\u666E\u901A');
      const qualityColor = getQualityColor(quality);
      const name = data.\u540D\u79F0 || slotName;
      const enhance = data.\u5F3A\u5316\u7B49\u7EA7 || 0;
      const enhanceDisplay = enhance > 0 ? `+${enhance}` : '';
      const enhanceDataVal = enhance > 0 ? `+${enhance}` : '0';

      switch (type) {
        case 'weapon':
          content = buildFusionWeaponContent(data);
          break;
        case 'armor':
        case 'accessory':
          content = buildFusionArmorContent(data, type);
          break;
        case 'item':
          content = buildFusionItemContent(data);
          break;
        default:
          return;
      }

      headerHtml = `
        <div class="f-header">
          <div class="f-meta-row">
            <span class="f-quality">${translateStatusBarRuntimeText(quality)}</span>
            <span class="f-type">// ${translateStatusBarRuntimeText(slotName)}</span>
          </div>
          <div class="f-title-row">
            <span class="f-enhance" data-val="${enhanceDataVal}">${enhanceDisplay}</span>
            <span class="f-name">${translateStatusBarRuntimeText(name)}</span>
          </div>
        </div>
      `;
    }

    const popupHtml = `
      <div id="${SCRIPT_ID}-popup" class="fusion-popup-overlay">
        <div class="fusion-card" style="--quality-color: ${type === 'status' ? '#2D3436' : getQualityColor(normalizeQualityName(data.\u54C1\u8D28 || '\u666E\u901A'))}">
          <button class="popup-close" type="button" title="Đóng" aria-label="Đóng"><i class="ri-close-line" aria-hidden="true"></i></button>
          ${headerHtml}
          ${content}
        </div>
      </div>
    `;

    $(`#${SCRIPT_ID}-panel`).append(popupHtml);

    // 绑定关闭事件
    $(`#${SCRIPT_ID}-popup`).on('click', function (e) {
      if (e.target === this || $(e.target).closest('.popup-close').length) {
        $(this).remove();
      }
    });

    // ========== 辅助函数：更新弹窗内容而不关闭 ==========
    const updateSkillPopupContent = (skillName) => {
      const data = fetchLatestMvuData();
      const skillData = getSkillDisplayData(data, skillName);
      if (!skillData) return;

      // 更新弹窗内容
      const $popup = $(`#${SCRIPT_ID}-popup`);
      const $card = $popup.find('.fusion-card');

      // 重新生成内容
      const newContent = buildFusionSkillContent(skillData, skillName);
      $card.find('.f-stat-bar, .f-content, .skill-actions-new').remove();
      $card.append(newContent);

      // 更新背景状态栏
      refreshStatusBar();
    };

    // ========== 技能等级加减按钮事件 ==========
    $(`#${SCRIPT_ID}-popup`).on('click', '.level-btn:not(.disabled)', async function (e) {
      e.stopPropagation();
      if (skillMutationInFlight) {
        showToast('info', 'Đang lưu thay đổi kỹ năng, vui lòng chờ');
        return;
      }
      skillMutationInFlight = true;
      try {
      const skillName = $(this).attr('data-skill');
      const action = $(this).attr('data-action');
      if (!skillName || !action) return;

      const data = fetchLatestMvuData();
      const skillTree = data?.\u4EBA\u7269?.\u6280\u80FD\u6811;
      const charLevel = data?.\u4EBA\u7269?.\u7B49\u7EA7 || 1;

      if (!skillTree) {
        log.warn('Không tồn tại dữ liệu cây kỹ năng');
        return;
      }

      let result;
      switch (action) {
        case 'up':
          result = upgradeSkill(skillName, skillTree, charLevel);
          break;
        case 'down':
          result = downgradeSkill(skillName, skillTree);
          break;
        case 'max':
          result = maxSkill(skillName, skillTree, charLevel);
          break;
        case 'min':
          result = resetSkillToMin(skillName, skillTree);
          break;
        default:
          return;
      }

      if (result.success) {
        syncSkillSlots(skillTree, data?.\u4EBA\u7269, data);
        const saved = await updateMvuSkillTree(skillTree, data?.\u4EBA\u7269);
        if (!saved) {
          showToast('error', 'Lưu kỹ năng thất bại');
          return;
        }
        updateSkillPopupContent(skillName);
        log.info(`Kỹ năng ${skillName} thao tác ${action} thành công`);
      } else {
        log.warn(`Thao tác kỹ năng thất bại: ${result.msg}`);
      }
      } finally {
        skillMutationInFlight = false;
      }
    });

    // ========== 职业特殊技能习得按钮事件 ==========
    $(`#${SCRIPT_ID}-popup`).on('click', '.skill-learn-special', async function (e) {
      e.stopPropagation();
      if (skillMutationInFlight) {
        showToast('info', 'Đang lưu thay đổi kỹ năng, vui lòng chờ');
        return;
      }
      skillMutationInFlight = true;
      try {
      const skillName = $(this).attr('data-skill');
      if (!skillName) return;

      const data = fetchLatestMvuData();
      const skillTree = data?.\u4EBA\u7269?.\u6280\u80FD\u6811;
      const charLevel = data?.\u4EBA\u7269?.\u7B49\u7EA7 || 1;

      if (!skillTree) return;

      const result = upgradeSkill(skillName, skillTree, charLevel);
      if (result.success) {
        const saved = await updateMvuSkillTree(skillTree, data?.\u4EBA\u7269);
        if (!saved) {
          showToast('error', 'Lưu kỹ năng thất bại');
          return;
        }
        updateSkillPopupContent(skillName);
        log.info(`Đã học kỹ năng đặc biệt nghề ${skillName}`);
      }
      } finally {
        skillMutationInFlight = false;
      }
    });

    // ========== 技能装备按钮事件 ==========
    $(`#${SCRIPT_ID}-popup`).on('click', '.skill-equip-btn.equip', async function (e) {
      e.stopPropagation();
      const skillName = $(this).attr('data-skill');
      const comboSlotMetaRaw = $(this).attr('data-slot-meta') || '';
      if (!skillName) return;

      // 战斗中禁止更换技能
      if (isInBattle()) {
        showToast('warning', 'Không thể thay kỹ năng trong chiến đấu');
        return;
      }

      const currentData = fetchLatestMvuData();
      const skillTree = currentData?.\u4EBA\u7269?.\u6280\u80FD\u6811;

      if (!skillTree) {
        log.warn('Không tồn tại dữ liệu cây kỹ năng');
        return;
      }

      if (comboSlotMetaRaw) {
        showComboSkillPicker(comboSlotMetaRaw, skillName);
        return;
      }

      const result = equipSkillToSlot(skillName, skillTree, currentData?.\u4EBA\u7269);
      if (result.success) {
        const saved = await updateMvuSkillTree(skillTree, currentData?.\u4EBA\u7269);
        if (!saved) {
          showToast('error', 'Lưu kỹ năng thất bại');
          return;
        }
        updateSkillPopupContent(skillName);
        log.info(`Đã trang bị kỹ năng ${skillName}`);
      } else {
        log.warn(`Trang bị kỹ năng thất bại: ${result.msg}`);
        showToast('error', result.msg);
      }
    });

    // ========== 技能卸下按钮事件 ==========
    $(`#${SCRIPT_ID}-popup`).on('click', '.skill-equip-btn.unequip', async function (e) {
      e.stopPropagation();
      const skillName = $(this).attr('data-skill');
      const comboSlotMetaRaw = $(this).attr('data-slot-meta') || '';
      if (!skillName) return;

      // 战斗中禁止更换技能
      if (isInBattle()) {
        showToast('warning', 'Không thể thay kỹ năng trong chiến đấu');
        return;
      }

      const currentData = fetchLatestMvuData();
      const skillTree = currentData?.\u4EBA\u7269?.\u6280\u80FD\u6811;

      if (!skillTree) {
        log.warn('Không tồn tại dữ liệu cây kỹ năng');
        return;
      }

      if (comboSlotMetaRaw) {
        const slotMeta = parseSlotMeta(comboSlotMetaRaw);
        if (!slotMeta) return;
        const ok = await setComboSlotAssignment(slotMeta, '');
        if (!ok) {
          showToast('error', 'Lưu ô kỹ năng tổ hợp thất bại');
          return;
        }
        $(`#${SCRIPT_ID}-popup`).remove();
        showToast('success', `Đã tháo ${translateStatusBarRuntimeText(slotMeta.title)}`);
        setTimeout(refreshStatusBar, 80);
        return;
      }

      const result = unequipSkillFromSlot(skillName, skillTree, currentData?.\u4EBA\u7269);
      if (result.success) {
        const saved = await updateMvuSkillTree(skillTree, currentData?.\u4EBA\u7269);
        if (!saved) {
          showToast('error', 'Lưu kỹ năng thất bại');
          return;
        }
        updateSkillPopupContent(skillName);
        log.info(`Đã tháo kỹ năng ${skillName}`);
      } else {
        log.warn(`Tháo kỹ năng thất bại: ${result.msg}`);
        showToast('error', result.msg);
      }
    });
  };
  const showComboSkillPicker = (slotMetaRaw, replaceSkillName = '') => {
    const { $ } = getCore();
    const data = fetchLatestMvuData();
    const slotMeta = parseSlotMeta(slotMetaRaw);
    if (!slotMeta || !slotMeta.comboSlot) return;
    const skillList = data?.\u4EBA\u7269?.\u6280\u80FD\u6811?.\u6280\u80FD\u5217\u8868 || {};
    const comboState = getComboEquipState(data);
    const activeNames = new Set(getComboActiveSkillNames(comboState, slotMeta.groupKey));
    if (replaceSkillName) activeNames.delete(replaceSkillName);
    const charLevel = data?.\u4EBA\u7269?.\u7B49\u7EA7 || 1;
    const available = Object.entries(skillList).filter(([name, skill]) => {
      if (name === replaceSkillName) return false;
      if (activeNames.has(name)) return false;
      if ((skill?.\u5F53\u524D\u7B49\u7EA7 || 0) === 0) return false;
      const tierCfg = TIER_CONFIG[skill.\u9636\u4F4D || ''];
      if (tierCfg && charLevel < tierCfg.\u4E60\u5F97\u7B49\u7EA7) return false;
      return (slotMeta.allowedTiers || []).includes(skill.\u9636\u4F4D || '');
    });

    if (available.length === 0) {
      showToast('warning', `${translateStatusBarRuntimeText(slotMeta.title)} không có kỹ năng có thể trang bị`);
      return;
    }

    const listHtml = available.map(([name, skill]) => {
      const tier = skill.\u9636\u4F4D || '\u57FA\u7840';
      const iconSvg = getSkillIcon(skill.\u7C7B\u578B || '\u4E3B\u52A8', tier);
      const lv = skill.\u5F53\u524D\u7B49\u7EA7 || 0;
      return `
        <div class="combo-skill-picker-item" data-combo-pick="${name}" data-slot-meta="${slotMetaRaw}">
          <div style="width:32px;height:32px;display:flex;align-items:center;justify-content:center;flex-shrink:0;">${iconSvg}</div>
          <div class="combo-skill-picker-info">
            <div class="combo-skill-picker-name">${name}</div>
            <div class="combo-skill-picker-meta">${translateStatusBarRuntimeText(skill.\u7C7B\u578B || '\u4E3B\u52A8')} · ${translateStatusBarRuntimeText(tier)} · Lv.${lv}</div>
          </div>
        </div>
      `;
    }).join('');

    $(`#${SCRIPT_ID}-popup`).remove();
    const popupHtml = `
      <div id="${SCRIPT_ID}-popup" class="fusion-popup-overlay">
        <div class="fusion-card">
          <button class="popup-close" type="button" title="Đóng" aria-label="Đóng"><i class="ri-close-line" aria-hidden="true"></i></button>
          <div class="f-header">
            <div class="f-meta-row">
              <span class="f-quality">Ô tổ hợp</span>
              <span class="f-type">// ${translateStatusBarRuntimeText(slotMeta.title)}</span>
            </div>
            <div class="f-title-row">
              <span class="f-name">Chọn kỹ năng</span>
            </div>
          </div>
          <div class="combo-skill-picker">
            <div class="combo-skill-picker-title">Kỹ năng có thể trang bị</div>
            <div class="combo-skill-picker-list">${listHtml}</div>
          </div>
        </div>
      </div>
    `;
    $(`#${SCRIPT_ID}-panel`).append(popupHtml);
    $(`#${SCRIPT_ID}-popup`).on('click', function (e) {
      if (e.target === this || $(e.target).closest('.popup-close').length) {
        $(this).remove();
      }
    });
    $(`#${SCRIPT_ID}-popup`).on('click', '.combo-skill-picker-item', async function (e) {
      e.stopPropagation();
      const pickedSkill = $(this).attr('data-combo-pick');
      const metaRaw = $(this).attr('data-slot-meta') || '';
      const meta = parseSlotMeta(metaRaw);
      if (!pickedSkill || !meta) return;
      const ok = await setComboSlotAssignment(meta, pickedSkill);
      if (!ok) {
        showToast('error', 'Lưu ô kỹ năng tổ hợp thất bại');
        return;
      }
      $(`#${SCRIPT_ID}-popup`).remove();
      showToast('success', `Đã cấu hình ${translateStatusBarRuntimeText(meta.title)}`);
      setTimeout(refreshStatusBar, 80);
    });
  };

  // 构建状态效果内容 (Fusion风格)
  const buildFusionStatusContent = (data) => {
    const duration = data.\u6301\u7EED\u65F6\u95F4 || 'Vĩnh viễn';
    const attrEffects = data.\u5C5E\u6027\u5F71\u54CD || {};
    const specialEffect = data.\u7279\u6B8A\u5F71\u54CD || 'Không có ảnh hưởng đặc biệt';

    let attrHtml = '';
    if (Object.keys(attrEffects).length > 0) {
      const attrRows = Object.entries(attrEffects).map(([attr, val]) => `
        <div class="f-data-row">
          <span class="f-data-label"><i class="ri-arrow-right-s-line"></i> ${translateStatusBarRuntimeText(attr)}</span>
          <span class="f-data-val ${val >= 0 ? 'val-positive' : 'val-negative'}">${val >= 0 ? '+' : ''}${val}</span>
        </div>
      `).join('');

      attrHtml = `
        <div class="f-data-group">
          ${attrRows}
        </div>
      `;
    }

    return `
      <div class="f-stat-bar">
        <div class="f-mini-stat">
          <span class="f-ms-label">Thời lượng</span>
          <span class="f-ms-val">${translateStatusBarRuntimeText(duration)}</span>
        </div>
      </div>
      <div class="f-content">
        ${attrHtml}
        <div class="f-section-title"><i class="ri-magic-line"></i> Ảnh hưởng đặc biệt</div>
        <div class="f-effect-box">${formatFusionText(translateStatusBarRuntimeText(specialEffect))}</div>
      </div>
    `;
  };

  const escapeFusionText = (value) => String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');

  const formatFusionText = (value) => escapeFusionText(value).replace(/\r?\n/g, '<br>');

  const parseEffectEntries = (effectText) => {
    const normalized = String(effectText ?? '').trim();
    if (!normalized || normalized === '\u65E0' || normalized === 'Không') return null;

    const entries = [];
    const starts = [];
    const entryStartPattern = /(^|[\uFF1B;\r\n])\s*\[([^\[\]\r\n]{1,40})\]\s*/g;
    let match;

    while ((match = entryStartPattern.exec(normalized)) !== null) {
      const label = match[2].trim();
      const bracketOffset = match[0].lastIndexOf('[');
      const labelStart = match.index + bracketOffset;
      const contentStart = match.index + match[0].length;

      if (!label || /[+\-*/\u00d7%=]/.test(label) || /^\d/.test(label)) continue;
      starts.push({
        label,
        labelStart,
        contentStart,
        delimiterStart: match.index
      });
    }

    if (starts.length === 0 || starts[0].labelStart !== 0) return null;

    for (let i = 0; i < starts.length; i++) {
      const current = starts[i];
      const next = starts[i + 1];
      const contentEnd = next ? next.delimiterStart : normalized.length;
      const label = current.label;
      const content = normalized.slice(current.contentStart, contentEnd).trim();
      if (!label || !content) return null;
      entries.push({ label, content });
    }

    return entries.length > 0 ? entries : null;
  };

  const renderFusionEffectContent = (effectText) => {
    const parsedEntries = parseEffectEntries(effectText);
    if (!parsedEntries) {
      return `<div class="f-effect-box">${formatFusionText(translateStatusBarRuntimeText(effectText || 'Không'))}</div>`;
    }

    const entriesHtml = parsedEntries.map(({ label, content }) => `
      <div class="f-effect-entry">
        <div class="f-effect-entry-accent"></div>
        <div class="f-effect-entry-content">
          <div class="f-effect-entry-label">${escapeFusionText(label)}</div>
          <div class="f-effect-entry-body">${formatFusionText(content)}</div>
        </div>
      </div>
    `).join('');

    return `<div class="f-effect-list">${entriesHtml}</div>`;
  };

  const normalizeWorldViewName = (name) => {
    const value = String(name || '').trim();
    if (value === 'Hành lang Sáng thế' || value === 'Hành Lang Sáng Thế' || value === '\u521B\u4E16\u56DE\u5ECA5.0\u5148\u884C\u7248') return '\u521B\u4E16\u56DE\u5ECA';
    if (value === 'Sword Art Online') return '\u5200\u5251\u795E\u57DF';
    if (value === 'Đại Minh Chí Dị') return '\u5927\u660E\u5FD7\u5F02';
    if (value === 'Đồ Long và Đô Thị Thường Nhật' || value === 'Đồ Long Và Đô Thị Thường Nhật' || value === 'Đồ long và đô thị thường nhật') return '\u5C60\u9F99\u4E0E\u90FD\u5E02\u65E5\u5E38';
    if (value === 'Kiếm Hổ Phách' || value === 'Hổ Phách Chi Kiếm') return '\u7425\u73C0\u4E4B\u5251';
    if (value === 'Quỷ Bí Địa Hải') return '\u8BE1\u79D8\u5730\u6D77';
    return value;
  };
  const getCurrentWorldView = (data) => normalizeWorldViewName(data?.\u7CFB\u7EDF\u914D\u7F6E?.\u4E16\u754C\u89C2 || data?.['Cấu hình hệ thống']?.['Thế giới quan'] || '');
  const isAmberSwordWorldView = (data) => getCurrentWorldView(data) === '\u7425\u73C0\u4E4B\u5251';
  const isDaMingWorldView = (data) => getCurrentWorldView(data) === '\u5927\u660E\u5FD7\u5F02';

  // ==================== Quyển hành động phụ bản (Đô thị / Kiếm Hổ Phách / Quỷ Bí Địa Hải) ====================
  const SCENARIO_LEDGER_WORLD_VIEW = '\u5C60\u9F99\u4E0E\u90FD\u5E02\u65E5\u5E38';
  const isUrbanDragonWorldView = (data) => getCurrentWorldView(data) === SCENARIO_LEDGER_WORLD_VIEW;
  const isSeaWorldView = (data) => getCurrentWorldView(data) === '\u8BE1\u79D8\u5730\u6D77';
  const isScenarioLedgerWorldView = (data) => isUrbanDragonWorldView(data) || isAmberSwordWorldView(data) || isSeaWorldView(data);
  const shouldHideRaceChessForWorldView = (data) => isAmberSwordWorldView(data) || isDaMingWorldView(data) || isUrbanDragonWorldView(data) || isSeaWorldView(data);
  const getScenarioLedgerKinds = (data) => {
    if (isAmberSwordWorldView(data)) return ['amber'];
    if (isSeaWorldView(data)) return ['sea'];
    if (isUrbanDragonWorldView(data)) return ['fright', 'dragon'];
    return [];
  };
  const SCENARIO_CATALOGS = {
    sea: {
      key: '\u8BE1\u79D8\u5730\u6D77\u526F\u672C',
      title: 'Quỷ Bí Địa Hải',
      icon: 'ri-compass-3-line',
      entries: [
  {
    "order": "01",
    "name": "01-Chương Đảo Tượng Vàng",
    "category": "Tuyến chính Quỷ Bí Địa Hải",
    "summary": "Địa Hải là đại dương nằm dưới lòng đất: không có bầu trời sao hay mặt trăng, trên đỉnh đầu là tầng đá ngầm, bóng tối là trạng thái bình thường; trong bóng tối quái vật nhiều hơn cá, nhân loại bám víu sinh tồn trên các đảo, \"không nhìn, không nghe, không nghĩ\" là luật sắt giữ mạng của thủy thủ."
  },
  {
    "order": "02",
    "name": "02-Chương Đảo Chuột",
    "category": "Tuyến chính Quỷ Bí Địa Hải",
    "summary": "Quần đảo San Hô: hòn đảo lớn có đủ Hiệp hội Nhà Thám Hiểm, xưởng đóng tàu, ngân hàng và chợ đen; tỷ lệ tử vong của tàu thám hiểm ra khơi lên tới một phần năm, nhà thám hiểm từ lâu đã từ anh hùng trở thành \"lũ ngốc tìm chết\" trong lời bàn tán sau lưng."
  },
  {
    "order": "03",
    "name": "03-Chương Đảo Ám Tinh",
    "category": "Tuyến chính Quỷ Bí Địa Hải",
    "summary": "Charles nhờ chuyến thám hiểm đảo cấp năm thu về 1,45 triệu đồng Hồi Âm, tàu Kỳ Lân Biển hoàn tất tu sửa, kết nạp thêm xạ thủ chuột Lily, dẫn dắt Băng Gạc, Dip, Knona, James, Frey cùng đội ngũ tiến lên phía bắc khám phá rìa biển cực bắc."
  },
  {
    "order": "04",
    "name": "04-Chương Hộp Gương",
    "category": "Tuyến chính Quỷ Bí Địa Hải",
    "summary": "Trong thời gian tàu Kỳ Lân Biển đại tu, trước khi dò hỏi tin tức Sodom ở buổi họp thứ Bảy và làm quen với Thánh Phẩm Nhân Cord, Charles bị mục sư giáo phái gốc của Giáo hội Quang Minh (Giáo hội Mặt Trời) là Sonny bám theo đòi nhận ủy thác \"thanh trừng dị đoan trong giáo hội\", bị từ chối nên ôm hận."
  },
  {
    "order": "05",
    "name": "05-Chương Vua Sodom",
    "category": "Tuyến chính Quỷ Bí Địa Hải",
    "summary": "Ngày diễn ra phiên đấu giá lần thứ 157 của Sodom."
  },
  {
    "order": "06",
    "name": "06-Chương Đảo Thủ Phương Nam",
    "category": "Tuyến chính Quỷ Bí Địa Hải",
    "summary": "Charles vừa qua cơn trọng thương, đạt được thỏa thuận cùng chung sống với nhân cách thứ hai \"Richard\" trong cơ thể (nhờ đa nhân cách nên duy trì được thể lực 096 suốt cả ngày), trong tay nắm hải đồ đánh dấu chuỗi đảo phương Nam — Vùng Đất Ánh Sáng trong bài đồng dao hóa ra nằm ở phía nam."
  },
  {
    "order": "07",
    "name": "07-Chương Nghỉ Chặng Đảo San Hô",
    "category": "Tuyến chính Quỷ Bí Địa Hải",
    "summary": "Sau chuyến ra khơi đầu tiên trở về, Charles cùng các thủy thủ kỳ cựu đồng loạt xuất hiện ảo thanh (lời nguyền của thần linh cộng hưởng với ô nhiễm tinh thần của vùng biển), bác sĩ yêu cầu nghỉ dưỡng triệt để."
  },
  {
    "order": "08",
    "name": "08-Chương Mê Cung Đầm Lầy",
    "category": "Tuyến chính Quỷ Bí Địa Hải",
    "summary": "Ngày 2 tháng 1 năm thứ chín sau khi xuyên không, tàu Kỳ Lân Biển ra khơi hơn hai mươi ngày, tài nguyên cạn kiệt; nhật ký Charles ghi: cuộc chinh phạt của Elizabeth trên đảo 1002 \"không mấy thuận lợi\", ba con tàu của Cord đã hành động, \"không biết Anna giờ đang ở đâu, có lẽ có thể... [gạch bỏ]\"."
  },
  {
    "order": "09",
    "name": "09-Chương Chi Giả Tân Thủ",
    "category": "Tuyến chính Quỷ Bí Địa Hải",
    "summary": "Tàu Kỳ Lân Biển vừa thoát chết trong gang tấc khỏi một hòn đảo mê cung đang chìm: đại phó Băng Gạc dựa vào hình vẽ trên tường dẫn đường, ánh sáng mặt trời từ Hộp Gương tiêu diệt đàn bọ \"Dày Vò\", cả đoàn rút tới cửa ra dưới nước có tàu Kỳ Lân Biển ứng cứu, còn cả hòn đảo chìm nhanh không ngừng."
  },
  {
    "order": "10",
    "name": "10-Chương Thành Phố Giả Dối",
    "category": "Tuyến chính Quỷ Bí Địa Hải",
    "summary": "Tàu Kỳ Lân Biển cập bến hòn đảo được bao bọc bởi bức tường khổng lồ màu trắng xám: bên trong neo đậu con tàu thám hiểm mất tích hai tháng không có dấu vết giao tranh của Giáo hội Quang Minh (tàu Thần Vận), trên lớp bụi in một hàng dấu chân sáu ngón, trên đảo có sinh vật sống cách vài ngày lại lên tàu lấy đồ."
  },
  {
    "order": "11",
    "name": "11-Chương Viễn Chinh Khởi Hành",
    "category": "Tuyến chính Quỷ Bí Địa Hải",
    "summary": "Charles (tên thật Cao Chí Minh) lưu lạc ở Địa Hải đã chín năm, trong đầu tồn tại nhân cách thứ hai có ý niệm bản ngã riêng tên \"Richard\", cả hai dùng chung một thân xác."
  },
  {
    "order": "12",
    "name": "12-Chương Đảo Thiên Thủy",
    "category": "Tuyến chính Quỷ Bí Địa Hải",
    "summary": "Hạm đội viễn chinh của Charles (tổng cộng mười bảy tàu sau khủng hoảng vây cá) thả neo ngoài khơi Đảo Thiên Thủy."
  },
  {
    "order": "13",
    "name": "13-Chương Vùng Đất Ánh Sáng",
    "category": "Tuyến chính Quỷ Bí Địa Hải",
    "summary": "Hạm đội Charles chất đầy nước ngọt và nhiên liệu hướng về tận cùng hải đồ, chỉ còn cách \"Vùng Đất Ánh Sáng\" ba ngày đường; thủy thủ bắt đầu có dấu hiệu bệnh thiếu vitamin C, tiếng thì thầm bên tai và ác mộng của Charles ngày càng dữ dội."
  },
  {
    "order": "14",
    "name": "14-Chương Xây Dựng Đảo Hy Vọng",
    "category": "Tuyến chính Quỷ Bí Địa Hải",
    "summary": "Charles dẫn mười ba tàu thám hiểm cập bến hòn đảo được ánh mặt trời vĩnh hằng bao phủ (vốn mười bảy tàu, tổn thất bốn tàu sau trận Đảo Thiên Thủy)."
  },
  {
    "order": "15",
    "name": "15-Chương Đảo Hà Phương",
    "category": "Tuyến chính Quỷ Bí Địa Hải",
    "summary": "Charles gieo mình từ mái vòm xuống rồi bặt vô âm tín, sống chết chưa rõ."
  },
  {
    "order": "16",
    "name": "16-Chương Thần Dụ Thự Quang",
    "category": "Tuyến chính Quỷ Bí Địa Hải",
    "summary": "Mở màn chương này: tàu Kỳ Lân Biển dưới sự chỉ huy của đại phó Băng Gạc vượt biển tới ngoài khơi Đảo Hà Phương xin cập cảng, trong khi thuyền trưởng Charles (phát điên suốt ba năm) đang bị giam giữ trên Đảo Hà Phương."
  },
  {
    "order": "17",
    "name": "17-Chương Kính Ảnh DE1344",
    "category": "Tuyến chính Quỷ Bí Địa Hải",
    "summary": "Mở màn chương này: tàu Kỳ Lân Biển sau khi được hoạt hóa chở Charles cùng toàn bộ thủy thủ hướng tới mục tiêu đầu tiên — hòn đảo vô danh hợp cùng Đảo Thiên Thủy và Đảo Hy Vọng thành một tam giác đều."
  },
  {
    "order": "18",
    "name": "18-Chương Kẻ Lặn Sâu Biển Sương Mù",
    "category": "Tuyến chính Quỷ Bí Địa Hải",
    "summary": "Tổng đốc Charles mang hai lời nguyền thần linh (bác sĩ phán khó sống qua tuổi bốn mươi), theo sắp xếp của Anna đi xa xuống Nam Hải Vực, nhắm tới Đảo Tim Vỡ trong Biển Sương Mù tìm cách giải lời nguyền."
  },
  {
    "order": "19",
    "name": "19-Chương Tiên Tri Đảo Tim Vỡ và Mộng Cảnh 041",
    "category": "Tuyến chính Quỷ Bí Địa Hải",
    "summary": "Tàu Kỳ Lân Biển mang theo lượng dầu cá voi dự trữ cập bến Đảo Tim Vỡ: quần đảo gồm những đảo nhỏ như chiếc đĩa sứ vỡ vụn, quê hương của tộc Hake (cao ba mét, da xanh nhạt, cằm nhô, lông mày nối liền), mọi vật dụng và con người đều phóng đại gấp đôi, công nghệ thô sơ, tiền tệ lưu thông là đồng Kim Kron chứ không phải đồng Hồi Âm."
  },
  {
    "order": "20",
    "name": "20-Chương Tộc Hake và Bão Bắc Hải Vực",
    "category": "Tuyến chính Quỷ Bí Địa Hải",
    "summary": "Sau khi đau đớn mất ba thành viên rồi bổ sung nghỉ ngơi, Charles xác định mục tiêu tiếp theo: Đảo Chính của Quỹ Hội ở Bắc Hải Vực (nơi có hạng mục 319 giúp trích xuất báo cáo 003 và manh mối lối ra khỏi tiềm thức của anh)."
  },
  {
    "order": "21",
    "name": "21-Chương Đảo Hà Phương Diệt Vong",
    "category": "Tuyến chính Quỷ Bí Địa Hải",
    "summary": "Chiến tranh giữa bá chủ Bắc Hải Vực là Đảo Hà Phương (gia tộc Cavendish) và tổng đốc Đảo Anh Luân là Swan bùng nổ toàn diện: Swan điều khiển thành phố thép cơ khí \"Londo\" (trong tình báo và phần sau còn gọi là \"Lonka\") được bí mật đóng từ ba năm trước áp sát ngoài khơi, tia sáng trắng có thể chém ngang thân tàu khổng lồ cấp Titanic như Hoàng Gia Cự Nhân."
  },
  {
    "order": "22",
    "name": "22-Chương Quỹ Hội Đánh Chìm Đảo",
    "category": "Tuyến chính Quỷ Bí Địa Hải",
    "summary": "Tàu Kỳ Lân Biển mang theo lớp thủy thủ mới (Feuerbach, Tuba, West...) tiến lên phương bắc: Aaron từng nói trên Đảo Chính của Quỹ Hội (nằm xa hơn về phía bắc Đảo Hy Vọng) có người sống sót và đủ loại phương án ứng phó thảm họa."
  },
  {
    "order": "23",
    "name": "23-Chương Đảo Anh Luân Hủy Diệt",
    "category": "Tuyến chính Quỷ Bí Địa Hải",
    "summary": "Charles (Tổng đốc Đảo Hy Vọng, tên thật trên mặt đất là Cao Chí Minh) dẫn toàn bộ hạm đội xuất kích lần đầu trong lịch sử hải quân Đảo Hy Vọng (20 tàu hơi nước + 3 chiến hạm thép khổng lồ) tới thăm Đảo Anh Luân lớn nhất Bắc Hải Vực: bề ngoài đặt đóng tàu ngầm tác chiến dưới độ sâu 300 mét, mục đích thật là trục vớt di vật 319 chìm cùng hòn đảo và giải mã dữ liệu Quỹ Hội khắc trong não anh."
  },
  {
    "order": "24",
    "name": "24-Chương Cố Nhân Về Đảo",
    "category": "Tuyến chính Quỷ Bí Địa Hải",
    "summary": "Charles tỉnh dậy trong khoang tàu cách Đảo Anh Luân hơn trăm km, toàn thân quấn đầy băng gạc; Đảo Anh Luân đã bị \"Kẻ Hoan Yến Hoàng Hôn\" hiến tế sạch sẽ."
  },
  {
    "order": "25",
    "name": "25-Chương Cải Tạo Kỳ Lân Biển",
    "category": "Tuyến chính Quỷ Bí Địa Hải",
    "summary": "Đảo Anh Luân đã diệt vong (Tổng đốc Swan hiến tế cả đảo, sống chết chưa rõ), toàn bộ xưởng đóng tàu Đảo Hy Vọng ngừng việc phục vụ kế hoạch tàu ngầm của tổng đốc; tàu Kỳ Lân Biển lên ụ đại cải tạo với mục tiêu thám hiểm đáy biển nhân loại chưa từng chạm tới và trục vớt di vật 319 rơi xuống hố sâu Đảo Chính cũ."
  },
  {
    "order": "26",
    "name": "26-Chương Đáy Biển Đảo Chính",
    "category": "Tuyến chính Quỷ Bí Địa Hải",
    "summary": "Tàu Kỳ Lân Biển trong hình thái tàu ngầm tiến tới vùng biển nơi Đảo Chính Quỹ Hội cũ bị đánh chìm."
  },
  {
    "order": "27",
    "name": "27-Chương Quang Phục Đảo Hà Phương",
    "category": "Tuyến chính Quỷ Bí Địa Hải",
    "summary": "Hai tuyến song hành: một là chiến trường Đảo Hà Phương — cố thổ nhà Cavendish cách Đảo Hy Vọng hơn 1000 hải lý, nơi Margaret mượn hải quân Đảo Hy Vọng và pháo đài hải tặc Sodom phát động trận chiến thu hồi đảo; hai là tàu Kỳ Lân Biển trên đường về — Băng Gạc dính lời nguyền thần linh ngàn cân treo sợi tóc, nhanh nhất vẫn mất 7 ngày mới về tới Đảo Hy Vọng."
  },
  {
    "order": "28",
    "name": "28-Chương Trận Bảo Vệ Đảo Hy Vọng",
    "category": "Tuyến chính Quỷ Bí Địa Hải",
    "summary": "Charles đã giữ chức Tổng đốc Đảo Hy Vọng được ba năm: trên đảo có trường học, nhà tù, 2 vạn hải quân và 74 chiến hạm."
  },
  {
    "order": "29",
    "name": "29-Chương Bắc Tiến Tìm Cổng",
    "category": "Tuyến chính Quỷ Bí Địa Hải",
    "summary": "Sau trận chiến với Swan, Đảo Hy Vọng tổn thất mấy ngàn người, phủ tổng đốc trợ cấp tái thiết và miễn thuế bốn tháng khiến lòng dân càng gắn kết; Giáo phái Futan bị liệt là kẻ thù số một và bị treo thưởng truy nã."
  },
  {
    "order": "30",
    "name": "30-Chương Đảo Hồ Lô",
    "category": "Tuyến chính Quỷ Bí Địa Hải",
    "summary": "Tàu Kỳ Lân Biển theo tình báo của Giáo hoàng Giáo hội Quang Minh tìm tới một hòn đảo hình hồ lô cỡ Đảo Hy Vọng để kiếm \"cánh cửa\" lên mặt đất: ngoài bãi biển nằm vắt ngang một con tàu khách khổng lồ dài khoảng 120m rỉ sét lâu năm không còn sinh vật sống; trong đảo là khu rừng sặc sỡ như \"cầu vồng thối rữa\", đầy những người dây thừng đứng bất động ngay khi bị ánh mắt khóa chặt."
  },
  {
    "order": "31",
    "name": "31-Chương Mù Lòa Phục Minh",
    "category": "Tuyến chính Quỷ Bí Địa Hải",
    "summary": "Charles mang theo hải đồ \"lối ra cửa Đông lên mặt đất\" nhưng mất đôi mắt trở về Đảo Hy Vọng nghỉ ngơi; chính sự do Bộ trưởng Hành chính Leonardo và Đô đốc Hải quân Băng Gạc lo liệu, Đảo Hy Vọng lập đảo ba năm đang ở giai đoạn phát triển mạnh."
  },
  {
    "order": "32",
    "name": "32-Chương Lily",
    "category": "Tuyến chính Quỷ Bí Địa Hải",
    "summary": "Lily được Linda chẩn đoán đã bước vào tuổi già của loài chuột, chăm sóc tốt nhất cũng chỉ còn bốn tháng tuổi thọ, và \"lão hóa không có bất kỳ phương thuốc nào chữa được\"."
  },
  {
    "order": "33",
    "name": "33-Chương Đảo Bong Bóng",
    "category": "Tuyến chính Quỷ Bí Địa Hải",
    "summary": "Tàu Kỳ Lân Biển đồng hành cùng cự hạm trắng ngà của Giáo hội Quang Minh, theo hải đồ tiến về tọa độ \"cánh cửa\" lối ra mặt đất, chỉ còn cách đích hai trăm hải lý."
  },
  {
    "order": "34",
    "name": "34-Chương Đảo Hy Vọng Chuẩn Bị Mở Cổng",
    "category": "Tuyến chính Quỷ Bí Địa Hải",
    "summary": "Đoàn Charles mang theo chiến quả \"tìm thấy lối ra mặt đất\" lên đường trở về."
  },
  {
    "order": "35",
    "name": "35-Chương Tìm Chìa Khóa",
    "category": "Tuyến chính Quỷ Bí Địa Hải",
    "summary": "Tình cảm giữa Charles và Elizabeth thêm sâu đậm, còn Đảo Hy Vọng do bến tàu đình trệ nên lao động thất nghiệp, án cướp bóc gia tăng; vụ án liên hoàn \"Bóng Ma Ăn Não\" âm thầm bước sang nạn nhân thứ ba — não bị hút cạn qua lỗ tai, chết trong kinh hoàng tột độ mà không có dấu vết hiến tế."
  },
  {
    "order": "36",
    "name": "36-Chương Biển Rái Cá",
    "category": "Tuyến chính Quỷ Bí Địa Hải",
    "summary": "Tàu Kỳ Lân Biển hướng tới hòn đảo đầu tiên trong cụm năm hòn đảo gần điểm quản thúc V4."
  },
  {
    "order": "37",
    "name": "37-Chương Đảo Hy Vọng Khởi Hành Tìm Chìa Khóa",
    "category": "Tuyến chính Quỷ Bí Địa Hải",
    "summary": "Tàu Kỳ Lân Biển trải qua tử thương nặng nề, mang theo manh mối \"chìa khóa mở cánh cửa lên mặt đất đã bị chuyển tới hòn đảo cực xa\" lết thương về cảng (nhật ký: ngày 6 tháng 12 năm thứ 13 sau xuyên không)."
  },
  {
    "order": "38",
    "name": "38-Chương Quyến Tộc Tập Kích",
    "category": "Tuyến chính Quỷ Bí Địa Hải",
    "summary": "Tàu Kỳ Lân Biển nhổ neo hướng về \"hòn đảo xa nhất trong năm hòn đảo\" tìm chìa khóa; dọc đường Charles cưỡng ép hấp thụ di vật thứ ba, thủy thủ đoàn đã bổ sung đủ quân số (Knona tạm cầm lái thay Feuerbach, Aldrick thay quản máy hai)."
  },
  {
    "order": "39",
    "name": "39-Chương Đảo Di Động Số 68",
    "category": "Tuyến chính Quỷ Bí Địa Hải",
    "summary": "Tàu Kỳ Lân Biển lần theo vết cào đáy biển truy đuổi \"hòn đảo biết bò\" suốt mười lăm ngày, hòn đảo còn vòng vèo vẽ vòng tròn khiến vật tư chạm đáy — Charles đánh cược cả đường về, trích nửa số vật tư hồi trình để đơn độc tiến sâu."
  },
  {
    "order": "40",
    "name": "40-Chương Rãnh Vực Thẳm",
    "category": "Tuyến chính Quỷ Bí Địa Hải",
    "summary": "Tàu Kỳ Lân Biển thả neo ngoài xác đảo số 68 năm hải lý, sĩ khí thủy thủ dâng cao vì \"chuyến ra khơi không thương vong\"."
  },
  {
    "order": "41",
    "name": "41-Chương Thần Quang Minh Giáng Thế",
    "category": "Tuyến chính Quỷ Bí Địa Hải",
    "summary": "Charles một mình trôi về phía \"ánh sáng chìa khóa\" sâu trong quỷ thành dưới rãnh biển rồi bị khối cấu tạo cơ khí khổng lồ Lonka nuốt chửng; pháp trận hiến tế đồng tâm của Giáo hoàng đã sẵn sàng, bốn vật tế đủ mặt, chỉ thiếu cái bóng của \"Kẻ được thần Idic lựa chọn\"."
  },
  {
    "order": "42",
    "name": "42-Chương Về Đảo Tái Thiết",
    "category": "Tuyến chính Quỷ Bí Địa Hải",
    "summary": "Ánh sáng bảy màu do Quang Minh Thần giáng lâm mang lại (dân đảo gọi là \"Tử Quang\") quét sạch Địa Hải, nhân loại ở đại đa số các đảo gần như chết sạch; chỉ có Đảo Hy Vọng che kín nhà kính là bình yên vô sự."
  },
  {
    "order": "43",
    "name": "43-Chương Hành Trình Mặt Đất",
    "category": "Tuyến chính Quỷ Bí Địa Hải",
    "summary": "Charles dẫn hai phi thuyền lớn, năm phi thuyền nhỏ cùng toàn bộ hạm đội hải quân tiến về lối ra mặt đất, dọc đường ghé Đảo Vòng Thời Gian 010 (bong bóng thời không đã biến mất)."
  },
  {
    "order": "44",
    "name": "44-Chương Giao Dịch Futan",
    "category": "Tuyến chính Quỷ Bí Địa Hải",
    "summary": "Charles an cư tại Đảo Hy Vọng, xác lập hai mục tiêu lớn: chữa khỏi cho các thủy thủ phát điên vì thần lực Futan và tìm cách hồi phục cho Lily vẫn đang mang thân chuột."
  },
  {
    "order": "45",
    "name": "45-Chương Nơi Thần Giáng",
    "category": "Tuyến chính Quỷ Bí Địa Hải",
    "summary": "Charles lấy thân phận Tổng đốc Đảo Hy Vọng dẫn hạm đội (kỳ hạm phi thuyền bay + mấy chục chiến hạm + năm phi thuyền) viễn chinh Đông Hải Vực, thực hiện cuộc giao dịch mạo hiểm với Giáo phái Futan: dùng nơi ẩn náu của Đại Năng Giả Futan đổi lấy việc chữa điên cho nhóm cựu binh tàu Kỳ Lân Biển (Băng Gạc, Norden, Aldrick, Dip, Planck, Linda, Tuba...)."
  },
  {
    "order": "46",
    "name": "46-Chương Thảm Họa Quang Diệt",
    "category": "Tuyến chính Quỷ Bí Địa Hải",
    "summary": "Tàu Chiến Thắng chở các thủy thủ Kỳ Lân Biển đã hồi phục lý trí cùng hải quân Đảo Hy Vọng về cảng, sau lễ truy điệu toàn đảo bước vào giai đoạn tái thiết và hưởng lạc; Charles buông bỏ gánh nặng làm vị tổng đốc \"chỉ muốn sống cùng vợ con đến già\"."
  },
  {
    "order": "47",
    "name": "47-Chương Thám Hiểm Mặt Đất",
    "category": "Tuyến chính Quỷ Bí Địa Hải",
    "summary": "Đếm ngược ba năm khởi động, 73 tàu thám hiểm qua Đảo Ancha bay lên viễn chinh mặt đất tìm lại bóng tối, lấy \"Pháo Đài Hố Khổng Lồ\" (do Charles đặt tên) cạnh hố lớn làm căn cứ, chia khu khám phá theo quy hoạch Hiệp hội Nhà Thám Hiểm, di chuyển bằng những dãy xe hơi mới tinh chạy dầu cá voi."
  },
  {
    "order": "48",
    "name": "48-Chương Site 4",
    "category": "Tuyến chính Quỷ Bí Địa Hải",
    "summary": "Pháo Đài Hố Khổng Lồ trở thành tổng căn cứ thám hiểm mặt đất; Charles (Tổng đốc Đảo Hy Vọng, thuyền trưởng Kỳ Lân Biển) quyết sách ưu tiên lục soát quanh hướng 11 giờ (nơi thân xác Quang Minh Thần rơi xuống), đồng hồ đếm ngược còn ba năm."
  },
  {
    "order": "49",
    "name": "49-Chương Bóng Tối Ở Phương Tây",
    "category": "Tuyến chính Quỷ Bí Địa Hải",
    "summary": "Thoát chết khỏi Site 4, tàu Kỳ Lân Biển quay về chỉnh đốn: Pháo Đài Hố Khổng Lồ đã mở rộng thành tiểu thành, vật tư Địa Hải liên tục chuyển lên qua phi thuyền bay; Đảo Hy Vọng mở bốc thăm tặng nhà thu hút di dân (toàn đảo phủ mái che đen khổng lồ)."
  },
  {
    "order": "50",
    "name": "50-Chương Viễn Chinh Sa Mạc Gobi",
    "category": "Tuyến chính Quỷ Bí Địa Hải",
    "summary": "Nước biển không ngừng dâng cao, các hòn đảo liên tiếp bị nhấn chìm, tìm lại \"bóng tối\" là cọng rơm cứu mạng duy nhất của nhân loại Địa Hải."
  },
  {
    "order": "51",
    "name": "51-Chương Không Tồn Tại",
    "category": "Tuyến chính Quỷ Bí Địa Hải",
    "summary": "Đoàn Charles thu hoạch đầy ắp trở về: lấy được đoạn hình ảnh bóng tối bị đoạt mất cùng tọa độ bóng tối từ máy tính huyết nhục của 068, danh vọng nhà thám hiểm tăng vọt."
  },
  {
    "order": "52",
    "name": "52-Chương Tọa Độ Bóng Tối",
    "category": "Tuyến chính Quỷ Bí Địa Hải",
    "summary": "Có tọa độ bóng tối trong tay, Charles quyết định nâng cao năng lực giữ mạng rồi mới xuất chinh; vô số nhà thám hiểm bị phần thưởng \"phát hiện bóng tối\" thúc đẩy lần lượt lên đường."
  },
  {
    "order": "53",
    "name": "53-Chương Sơ Thám Đảo Bay",
    "category": "Tuyến chính Quỷ Bí Địa Hải",
    "summary": "Bức tường bóng tối khổng lồ đã được tìm thấy, lính nhân bản Quỹ Hội (mang khuôn mặt Feuerbach) vừa tiếp xúc liền tự sát toàn bộ, lực lượng không quân của chúng bị tồn tại bí ẩn đánh trọng thương rơi rụng."
  },
  {
    "order": "54",
    "name": "54-Chương Chia Sẻ Toàn Hải",
    "category": "Tuyến chính Quỷ Bí Địa Hải",
    "summary": "Sau chuyến thám sát đầu tiên trở về, bóng tối ở ngay trên đỉnh đầu, nhưng \"trên đó có những tồn tại mạnh ngang thần linh\"."
  },
  {
    "order": "55",
    "name": "55-Chương Đảo Bay Thứ Ba",
    "category": "Tuyến chính Quỷ Bí Địa Hải",
    "summary": "Tàu Kỳ Lân Biển hoàn tất cải tạo thành phi thuyền bay, quay lại bức tường bóng tối hội quân cùng hạm đội thám hiểm."
  },
  {
    "order": "56",
    "name": "56-Chương Đảo Bay 1189",
    "category": "Tuyến chính Quỷ Bí Địa Hải",
    "summary": "Bên trong một hòn đảo lơ lửng trên không."
  },
  {
    "order": "57",
    "name": "57-Chương Kế Hoạch Mồi Nhử",
    "category": "Tuyến chính Quỷ Bí Địa Hải",
    "summary": "Sau trận chiến đảo bay, mặt đất bước vào khoảng nghỉ chỉnh đốn kéo dài hai tháng."
  },
  {
    "order": "58",
    "name": "58-Chương Bóng Đen 005-3",
    "category": "Tuyến chính Quỷ Bí Địa Hải",
    "summary": "Kỳ hạn hai tháng đã đến."
  },
  {
    "order": "59",
    "name": "59-Chương Hợp Tác Quỹ Hội",
    "category": "Tuyến chính Quỷ Bí Địa Hải",
    "summary": "Tàu Kỳ Lân Biển mang thương tích hạ cánh về cứ điểm, thiết lập thỏa thuận hợp tác \"Quỹ Hội thám sát bên trái, Địa Hải thám sát bên phải\" cùng dò ranh giới bóng tối."
  },
  {
    "order": "60",
    "name": "60-Chương Quả Cầu Trắng và Ánh Sáng Xanh Lam",
    "category": "Tuyến chính Quỷ Bí Địa Hải",
    "summary": "Tàu Kỳ Lân Biển dựa theo bản đồ vẽ tay của Charles (để lại thiết bị liên lạc phía sau tránh bị theo dõi) tiến sâu vào cánh phải không hải bóng tối, bám sát vùng tím nguy hiểm hướng về ranh giới Quỹ Hội thám sát."
  },
  {
    "order": "61",
    "name": "61-Chương Giáo Hoàng Tập Kích Tàu",
    "category": "Tuyến chính Quỷ Bí Địa Hải",
    "summary": "Sau khi Giáo hoàng Leger và quái vật bán cơ khí Swan đột kích tàu Kỳ Lân Biển: xạ thủ Lily bị Leger xác định là vật chứa của \"Thanh Quang\" — một trong bảy luồng ánh sáng Quang Minh Thần — rồi bắt cóc; mũi tàu từng bị quái vật xúc tu nối với \"không gian thi thể thần linh\" nuốt mất quá nửa, phải nhờ dây leo Băng Gạc cùng cả đoàn hợp lực cắt bỏ."
  },
  {
    "order": "62",
    "name": "62-Chương Gia Sự Đảo Hy Vọng",
    "category": "Tuyến chính Quỷ Bí Địa Hải",
    "summary": "Charles dẫn đội quay về Địa Hải nghỉ ngơi chỉnh đốn."
  },
  {
    "order": "63",
    "name": "63-Chương Ranh Giới Bóng Tối",
    "category": "Tuyến chính Quỷ Bí Địa Hải",
    "summary": "Đoạn đầu xen kẽ song song với 《Gia Sự Đảo Hy Vọng》: Giáo hoàng Leger đưa Lily ẩn hành qua Pháo Đài Hố Khổng Lồ lẩn xuống Địa Hải; đoạn giữa Lily được thả về dưới sự \"quan sát\" của Tawil, Charles từ biệt gia đình trở lại mặt đất; đoạn sau nhảy thời gian — hai tháng sau Quỹ Hội tìm được một bên ranh giới bóng tối, lại tìm suốt một năm không kết quả."
  },
  {
    "order": "64",
    "name": "64-Chương Khối 38 Mặt",
    "category": "Tuyến chính Quỷ Bí Địa Hải",
    "summary": "Bóng tối của Địa Hải (một trong những nguyên nhân khiến nước biển dâng mạnh) bị cự quái \"Tam Bát Diện Thể\" nuốt vào bụng, hạm đội Quỹ Hội cùng thần linh tộc Hake hợp lực vây công; Feuerbach định sách lược \"lấy bóng của Charles làm dẫn để tìm bóng tối\", liên quân đã theo khối chóp cầu vồng lao vào khe nứt thời gian trong bụng nó."
  },
  {
    "order": "65",
    "name": "65-Chương SITE6 · Đợt 1",
    "category": "Tuyến chính Quỷ Bí Địa Hải",
    "summary": "Charles bị giam vào trạm ngầm dưới nước SITE 6 của Quỹ Hội (= \"Thần linh\" của tộc Hake): nơi đây có nhà máy đúc đồng Hồi Âm, thành phố treo ngược, vườn sinh thái, khu công nghiệp tự động và mái vòm treo thi thể thần linh của Tiến sĩ Pade."
  },
  {
    "order": "66",
    "name": "66-Chương Mặt Trời Của Leige",
    "category": "Tuyến chính Quỷ Bí Địa Hải",
    "summary": "Mảnh giấy cầu cứu của Charles được chuyển tới nơi, Anna và các cựu bộ hạ tàu Kỳ Lân Biển ngửa bài tại phủ Tổng đốc Đảo Hy Vọng."
  },
  {
    "order": "67",
    "name": "67-Chương Uy Hiếp Futan",
    "category": "Tuyến chính Quỷ Bí Địa Hải",
    "summary": "Sau khi phá hủy Quang Minh Thần Leger hóa thân thành mặt trời, Quỹ Hội thúc đẩy \"Kế hoạch số 3\": một \"bức tường đen\" nuốt chửng mọi thứ đã nhấn chìm Đảo Mèo (đệ nhất cường giả Địa Hải kiêm Tổng đốc Đảo Mèo Julio may mắn thoát thân sau khi bị nuốt)."
  },
  {
    "order": "68",
    "name": "68-Chương Thâm Nhập Biển Sương Mù",
    "category": "Tuyến chính Quỷ Bí Địa Hải",
    "summary": "Sau khi thiết lập thế răn đe Futan, Quỹ Hội bề ngoài rút quân nhưng ngầm tung chiêu."
  },
  {
    "order": "69",
    "name": "69-Chương Chém Não Thành Giếng",
    "category": "Tuyến chính Quỷ Bí Địa Hải",
    "summary": "Cuộc đối đầu giữa nhân loại Địa Hải và Quỹ Hội bước vào vùng nước sâu: Charles (Cao Chí Minh) nắm trong tay \"bốn vật tế mở cửa\" cùng giới hạn răn đe là cô con gái Thiểm Thiểm nên Quỹ Hội không dám hành động liều lĩnh; Charles chủ trì hội nghị Địa Hải nhưng vẫn bế tắc."
  },
  {
    "order": "70",
    "name": "70-Chương Quỹ Hội Diệt Vong",
    "category": "Tuyến chính Quỷ Bí Địa Hải",
    "summary": "SITE 2 đã chìm, máy tính trung tâm bán tê liệt, các trạm của Quỹ Hội đứt liên lạc và rơi vào thế cô lập không viện binh."
  },
  {
    "order": "71",
    "name": "71-Chương Ba Điều Ước",
    "category": "Tuyến chính Quỷ Bí Địa Hải",
    "summary": "Địa Hải sau khi Quỹ Hội diệt vong bước vào thời kỳ phồn vinh: tàu hỏa tầng đá lan khắp các đảo, công nghệ và bản vẽ truyền đi theo thương thuyền, giá đất hạ mạnh, những người sống sót sau tỷ lệ tử vong gần 80% giàu có chưa từng thấy, uy vọng của Charles lên tới đỉnh cao."
  },
  {
    "order": "72",
    "name": "72-Chương Đảo Anh Luân",
    "category": "Tuyến chính Quỷ Bí Địa Hải",
    "summary": "Charles (Tổng đốc Đảo Hy Vọng, bá chủ Bắc Hải Vực) theo hệ thống điều ước của 005 Tawil đã tìm lại dạ dày, đôi mắt và đôi tai, chỉ còn thiếu trái tim, da đầu hộp sọ, cánh tay cụt...; trái tim đã dung hợp với di vật và kết tinh mạch máu cần thay gấp."
  },
  {
    "order": "73",
    "name": "73-Chương SITE6 · Đợt 2",
    "category": "Tuyến chính Quỷ Bí Địa Hải",
    "summary": "Charles lắp tim cơ khí, \"kiếp nạn tuổi bốn mươi\" hóa ra chỉ là câu đùa lúc lâm chung của lão bác sĩ tàu; Anna dẫn liên quân Bắc Hải Vực thảo phạt Giáo phái Futan ở Đông Hải Vực, Hội nghị Địa Hải biểu quyết thông qua giải phóng Đông Hải Vực, chiến hạm bay \"Thự Quang Số 1\" ra mắt khiến cả đảo sôi trào."
  },
  {
    "order": "74",
    "name": "74-Chương Anna Rời Đảo",
    "category": "Tuyến chính Quỷ Bí Địa Hải",
    "summary": "Charles đã đánh tan chủ lực Quỹ Hội và tìm lại hộp sọ từ phế tích SITE 6, chỉ còn thiếu bàn tay trái là gom đủ toàn bộ cơ quan cho ba điều ước của 005."
  },
  {
    "order": "75",
    "name": "75-Chương Prunos",
    "category": "Tuyến chính Quỷ Bí Địa Hải",
    "summary": "Sau khi Anna rời đảo, Charles với thân phận Tổng đốc một mình nắm giữ Đảo Hy Vọng."
  },
  {
    "order": "76",
    "name": "76-Chương Tân Thần Giáo Mặt Đất",
    "category": "Tuyến chính Quỷ Bí Địa Hải",
    "summary": "Mặt đất · Đô thị hiện đại."
  },
  {
    "order": "77",
    "name": "77-Chương Tìm Kiếm Thuyền Trưởng",
    "category": "Tuyến chính Quỷ Bí Địa Hải",
    "summary": "Địa Hải."
  },
  {
    "order": "78",
    "name": "78-Chương Tàu Kỳ Lân Biển Khởi Hành",
    "category": "Tuyến chính Quỷ Bí Địa Hải",
    "summary": "Quốc gia nghèo ở hải ngoại."
  },
  {
    "order": "79",
    "name": "79-Chương Khúc Đệm Song Vị Diện",
    "category": "Tuyến chính Quỷ Bí Địa Hải",
    "summary": "Địa Hải · Hai vị diện."
  },
  {
    "order": "80",
    "name": "80-Chương Comoros Ấn Độ Dương",
    "category": "Tuyến chính Quỷ Bí Địa Hải",
    "summary": "Mặt đất · Tuyến hàng hải Ấn Độ Dương."
  },
  {
    "order": "81",
    "name": "81-Chương Trạm Thu Dung Số 24 Nam Cực",
    "category": "Tuyến chính Quỷ Bí Địa Hải",
    "summary": "Vùng biển gần đảo quốc lúc rạng sáng."
  },
  {
    "order": "82",
    "name": "82-Chương Đảo Hy Vọng và Liên Minh Tân Thần",
    "category": "Tuyến chính Quỷ Bí Địa Hải",
    "summary": "Đảo Hy Vọng: địa bàn của Charles."
  },
  {
    "order": "83",
    "name": "83-Chương Truy Tung",
    "category": "Tuyến chính Quỷ Bí Địa Hải",
    "summary": "Sau khi Charles đã thần cách hóa chất vấn 005 không thành, các Charles rải rác khắp các vị diện thống nhất mục tiêu mới: \"Tất cả quay về Địa Hải tìm Idic\"."
  },
  {
    "order": "84",
    "name": "84-Chương Trạm 66",
    "category": "Tuyến chính Quỷ Bí Địa Hải",
    "summary": "Cuộc truy tìm toàn quốc của Vương Kiến Thiết phát hiện mục tiêu qua một đoạn camera giám sát: cậu bé lang thang nấu mì gói bên thùng rác — Anna nhìn một cái liền nhận ra đó là \"chồng mình Charles\", nhưng hoàn cảnh lại trái ngược hoàn toàn với gia đình hạnh phúc trong ký ức anh, nguyên nhân chưa rõ."
  },
  {
    "order": "85",
    "name": "85-Chương Cao Chí Minh",
    "category": "Tuyến chính Quỷ Bí Địa Hải",
    "summary": "Anna theo địa chỉ tìm tới cạnh đường ray tàu hỏa sau chợ rau, gặp đứa trẻ lang thang bảy tám tuổi biệt danh \"Cẩu Bất Lý\" — đôi mắt \"trong trẻo đến cả Charles ở Địa Hải cũng không có\" chứng minh cậu chính là Charles (Cao Chí Minh) thuở nhỏ."
  },
  {
    "order": "86",
    "name": "86-Chương Thần Vỡ Vụn",
    "category": "Tuyến chính Quỷ Bí Địa Hải",
    "summary": "Phía Địa Hải: Đảo Mèo đang hồi sinh sau thảm họa \"Tử Quang\", Tổng đốc Julio dựa vào dân số cướp được khi chia chác Đông Hải Vực của Futan (những người Anna từng bỏ lại) để đẩy mạnh công nghiệp hóa hòng đuổi kịp Đảo Hy Vọng."
  },
  {
    "order": "87",
    "name": "87-Chương Hội Chị Em Mù Lòa",
    "category": "Tuyến chính Quỷ Bí Địa Hải",
    "summary": "Mặt đất: Anna đã giao phương pháp \"nhân loại hấp thụ dị thường\" cho Thần Vỡ Nát để đổi lấy bản đồ sắt hoạt động của IMF; mười vật dị thường bàn giao đúng hẹn (ba giờ sáng, bến số hai, container 59041), nghi lễ hấp thụ một chết một mất tích, tám thành công; dị thường sửa đổi ký ức vẫn nằm trong tay \"Hội Chị Em Mù\" (tông tộc cổ ở Nam Mỹ)."
  },
  {
    "order": "88",
    "name": "88-Chương Người Cũ",
    "category": "Tuyến chính Quỷ Bí Địa Hải",
    "summary": "Địa Hải: Đảo Hy Vọng do Băng Gạc thực tế cai quản, khóa học viên đầu tiên của học viện sắp tốt nghiệp; các Charles đã biết cảnh tượng tận thế và kích hoạt toàn bộ kế hoạch dự phòng."
  },
  {
    "order": "89",
    "name": "89-Chương Phương Án Tận Thế",
    "category": "Tuyến chính Quỷ Bí Địa Hải",
    "summary": "Địa Hải: Charles — cựu thuyền trưởng Kỳ Lân Biển, nay là vị thần huyết nhục khổng lồ như hòn đảo — nhìn thấy tận thế từ tàn ảnh tương lai: Địa Hải, mặt đất và tâm Trái Đất sẽ nối liền thành một khối vào một khoảnh khắc, hủy diệt mọi thứ."
  },
  {
    "order": "90",
    "name": "90-Chương Thự Quang và Phi Đao",
    "category": "Tuyến chính Quỷ Bí Địa Hải",
    "summary": "Mặt đất: IMF khép hồ sơ theo kết luận \"315 tử vong\" (giải phẫu: vỡ tâm thất trái xuất huyết cấp), hạ cấp truy bắt giao đặc vụ \"Bóng Tối\" theo dõi cậu bé 9 tuổi Cao Chí Minh; cậu bé nghe lời \"chú đeo mặt nạ\" mang theo thân xác khác của Anna trốn trên tầng thượng tòa nhà bỏ hoang, sống qua ngày bằng cách nhặt rác."
  },
  {
    "order": "91",
    "name": "91-Chương Băng Gạc Tập Kích Trạm",
    "category": "Tuyến chính Quỷ Bí Địa Hải",
    "summary": "Tuyến mặt đất."
  },
  {
    "order": "92",
    "name": "92-Chương Vòng Lặp Biển Băng",
    "category": "Tuyến chính Quỷ Bí Địa Hải",
    "summary": "Tuyến Địa Hải."
  },
  {
    "order": "93",
    "name": "93-Chương Giải Phẫu Edic",
    "category": "Tuyến chính Quỷ Bí Địa Hải",
    "summary": "Charles của vị diện này đã dùng huyết nhục khống chế Đảo Đản Sinh nơi thai nghén Quang Minh Thần, tự ước trong hai ngày sẽ hoàn toàn mất kiểm soát thành thần; bản thể anh hóa thành huyết nhục bịt kín miệng hố tâm Trái Đất, mặt đất hiện ra ánh sáng quái dị khiến nhân loại dị biến, hải quân Đảo Hy Vọng bất lực chỉ có thể phái các tử tự được huyết nhục anh tẩy lễ đi thám hiểm tâm đất."
  },
  {
    "order": "94",
    "name": "94-Chương London Ngầm",
    "category": "Tuyến chính Quỷ Bí Địa Hải",
    "summary": "Mặt đất: Anna (315) dẫn tàn quân ẩn nấp — sức mạnh Gương Khổng Lồ (đọc ký ức/hủy ký ức) mà Olivia mới hấp thụ vẫn chưa kiểm soát nổi, Chó Rừng khỏi lời nguyền và huấn luyện Cao Chí Minh dùng súng theo quy chuẩn IMF; nghi thức hấp thụ dị thường Anna để lại cho ma cà rồng bị rò rỉ toàn cầu khiến rò rỉ phóng xạ và nổ lớn xảy ra liên tiếp, các thế lực bị đè nén lâu nay rục rịch hành động."
  },
  {
    "order": "95",
    "name": "95-Chương Tái Tạo Thần Quang Minh",
    "category": "Tuyến chính Quỷ Bí Địa Hải",
    "summary": "Địa Hải: Charles vị diện này nắm Đảo Đản Sinh, chỉ còn vài giờ nữa là thành thần hoàn toàn; Lily đã gom đủ năm U Linh Thự Quang cùng Thự Quang Số 1 cho tròn con số bảy, thí nghiệm tạo thần nghìn năm trước sắp tái diễn — đây vừa là phương án dự phòng anh để lại cho các Charles vị diện khác, vừa là tấm vé để Lily trở về vị diện gốc gặp thuyền trưởng."
  },
  {
    "order": "96",
    "name": "96-Chương Tàu Dịch Bệnh Nhân Cách",
    "category": "Tuyến chính Quỷ Bí Địa Hải",
    "summary": "Vùng biển quốc tế Ấn Độ Dương, một chiếc du thuyền sang trọng ba tầng được hai khu trục hạm cũ kỹ hộ tống tiến tới điểm hẹn."
  },
  {
    "order": "97",
    "name": "97-Chương Chìa Khóa Thời Gian",
    "category": "Tuyến chính Quỷ Bí Địa Hải",
    "summary": "Địa Hải."
  },
  {
    "order": "98",
    "name": "98-Chương Báo Thù và Lựa Chọn",
    "category": "Tuyến chính Quỷ Bí Địa Hải",
    "summary": "Hai tuyến song hành."
  },
  {
    "order": "99",
    "name": "99-Chương Thành Thần",
    "category": "Tuyến chính Quỷ Bí Địa Hải",
    "summary": "Trước phong ấn Futan nơi Rãnh Biển Vực Thẳm."
  },
  {
    "order": "100",
    "name": "100-Chương Trận Chung Kết Mặt Đất",
    "category": "Tuyến chính Quỷ Bí Địa Hải",
    "summary": "Mặt đất."
  },
  {
    "order": "101",
    "name": "101-Chương Vòng Lặp Thời Gian",
    "category": "Tuyến chính Quỷ Bí Địa Hải",
    "summary": "Một năm sau trận chiến mặt đất, thế giới tái khởi động dưới câu chuyện \"dịch bệnh lưu hành\", IMF dùng trào lưu giải trí che lấp \"chân tướng năm 04\", trật tự áp đảo hỗn loạn; Anna (lấy tên giả Triệu Giai Giai) cùng Cao Chí Minh ẩn danh sống cuộc đời của người bình thường."
  }
]
    },
    "fright": {
      "key": "\u60CA\u609A\u4E50\u56ED\u526F\u672C",
      "title": "Kinh Tủng Lạc Viên",
      "icon": "ri-ghost-2-line",
      "entries": [
        {
          "order": "01",
          "name": "Hướng dẫn Tân thủ",
          "category": "Phụ bản đầu tiên",
          "summary": "Phụ bản hướng dẫn trong mật thất linh dị khép kín, phù hợp cho lần đầu đăng nhập Kinh Tủng Lạc Viên. Trọng tâm là minh họa sinh lực, thể năng, giá trị kinh hãi, tìm kiếm cảnh, đạo cụ tạm thời và chiến đấu cơ bản; quy trình ngắn, mục tiêu rõ ràng."
        },
        {
          "order": "02",
          "name": "Tình Trạng Nguy Kịch Ở Bệnh Viện",
          "category": "Giai đoạn tân thủ sớm",
          "summary": "Phụ bản huấn luyện tổ đội trong bệnh viện nhi bỏ hoang. Cốt lõi là méo mó không gian, nhiễu ảo giác và quy tắc mạnh yếu của ánh sáng do cậu bé tâm lực tạo ra; phù hợp để người chơi lần đầu trải nghiệm phối hợp đồng đội, điều tra điểm yếu và giao chiến với bản thể BOSS."
        },
        {
          "order": "03",
          "name": "Quỷ Ảnh Mê Thành",
          "category": "Giai đoạn tân thủ sớm",
          "summary": "Đô thị vòng lặp thời gian 30 phút. Người chơi phải ghi nhớ tuyến đường qua nhiều vòng lặp, lấy chìa khóa, phán đoán độ đáng tin của người sống sót, và kịp sửa phong ấn Cánh Cửa Ác Ma trước khi nó mất kiểm soát; phù hợp để luyện áp lực thời gian và quy hoạch lộ tuyến."
        },
        {
          "order": "04",
          "name": "Chương Nhà Ma Bên Hồ Núi",
          "category": "Giai đoạn đầu",
          "summary": "Phụ bản dinh thự linh dị phủ Usher. Không gian lệch vị, ảo giác thị giác, ánh sáng mạnh khắc chế oán linh và nhiệm vụ ẩn đan xen; phù hợp cho tổ đội giai đoạn đầu thăm dò, trọng tâm là nhận ra đường thật, phân bổ tài nguyên chiếu sáng và xử lý oán niệm của cặp anh em bị nguyền rủa."
        },
        {
          "order": "05",
          "name": "Chương Vô Song Tỏi",
          "category": "Giai đoạn đầu",
          "summary": "Phụ bản sinh tồn tổ đội trong đô thị sinh hóa. Virus Z biến thành phố thành vùng thảm họa xác sống Huyết Lang; quản trị viên và phái sinh giả trà trộn vào đội người chơi, phù hợp để thêm đếm ngược lây nhiễm, nghi ngờ thân phận, chạy trốn trong đô thị và xử lý dị thường kiểu PvP đột phát."
        },
        {
          "order": "06",
          "name": "Bảy điều kỳ bí trong trường học",
          "category": "Giai đoạn đầu",
          "summary": "Phụ bản quái đàm học đường chia nhóm thăm dò. Người chơi phải dựa vào các cuộc gọi điện thoại đúng giờ để đồng bộ manh mối, lần lượt phá giải bảy hiện tượng linh dị trong trường; phù hợp để tạo cảnh đội ngũ tách rời, thông tin bất đối xứng và cảm giác căng thẳng “sắp hết thời gian gọi”."
        },
        {
          "order": "07",
          "name": "Chương Đảo Thợ Săn",
          "category": "Giai đoạn đầu",
          "summary": "Phụ bản sinh tồn săn đuổi trên đảo hoang, cải biên từ “trò chơi nguy hiểm nhất”. Sau khi lên đảo, người chơi trở thành con mồi; trong cuộc truy săn năm giờ phải đặt bẫy, phản truy tung hoặc chính diện giết thợ săn, phù hợp cho sinh tồn dã ngoại và truy đuổi áp bức tâm lý."
        },
        {
          "order": "08",
          "name": "Sấm Sét Giáng Lâm",
          "category": "Giai đoạn đầu-giữa",
          "summary": "Đấu trường sát lục cổ võ 1v1v1. Sân sẽ định kỳ giáng sét, súng ống bị hạn chế, cận chiến được cường hóa, còn có thể thêm màn diễn cộng hưởng thi hiệu; phù hợp khi người chơi muốn đánh một trận đơn có phong cách hóa cao hoặc ba bên thăm dò lẫn nhau."
        },
        {
          "order": "09",
          "name": "Hỏi Đáp Tử Vong",
          "category": "Giai đoạn đầu-giữa",
          "summary": "Phụ bản show hỏi đáp siêu nhiên. Điểm trả lời, giác đấu trừng phạt, uy áp khán giả và sự khống chế sân của người dẫn chương trình tạo thành áp lực chính; phù hợp để người chơi liên tục chuyển giữa kiến thức, phản ứng, khẩu chiến và chiến đấu tại chỗ."
        },
        {
          "order": "10",
          "name": "Chương Địa Cầu Hoang Thổ",
          "category": "Giai đoạn giữa",
          "summary": "Trò chơi sát lục 3v3 ở Cựu Địa Cầu. Nhiệm vụ bề mặt là tiêu diệt đội địch, nhưng tầng sâu có thể phá cục ngược bằng cách điều tra phòng thí nghiệm Hồ Pha Lê, mặt đất hoang thổ và chân tướng làng Thần Hựu; phù hợp cho giai đoạn cân bằng giữa thi đấu và điều tra thế giới quan."
        },
        {
          "order": "11",
          "name": "Nhân Vật Chính Tiến Kích",
          "category": "Giai đoạn giữa",
          "summary": "Phụ bản kinh dị tổ đội bảy người. Giếng Oán, Trận Đoạt Hồn, thần xã bỏ hoang, Hào Quang Nhân Vật Chính và sự can thiệp bất thường của GM cùng tồn tại; phù hợp để dần đưa BUG hệ thống, phái sinh giả và tuyến ẩn vào trong thăm dò kinh dị thường quy."
        },
        {
          "order": "12",
          "name": "Kẻ Bỉ Ổi Là Ta",
          "category": "Giai đoạn giữa",
          "summary": "Phụ bản ác mộng nhà tù cao duy. Người chơi trúng độc tố 92 phút, phải tìm tuyến giải độc giữa ba tù nhân quái vật cấp cao, lời dối trá của cai ngục và thao túng không gian; phù hợp cho thoát khỏi mật thất, giao dịch với quái vật và áp lực giới hạn thời gian."
        },
        {
          "order": "13",
          "name": "Thương Linh Luận Kiếm",
          "category": "Giai đoạn giữa",
          "summary": "Phụ bản điều tra quỷ trấn võ hiệp. Quần tượng khách điếm, hung linh miếu hoang, Cảnh Trong Chuông và âm mưu Vô Tướng Ma Tâm lần lượt mở ra, cuối cùng dẫn tới chung cuộc luận kiếm; phù hợp để người chơi trải nghiệm điều tra giang hồ, thăm dò phe phái và âm mưu võ học."
        },
        {
          "order": "14",
          "name": "Đặc biệt · Trinh thám",
          "category": "Nhánh phụ giai đoạn giữa",
          "summary": "Án mạng mật thất trong trang viên năm 1985. Không có siêu nhiên hay kỹ năng nghiền ép; trọng tâm là thẩm vấn, thu chứng cứ, dòng thời gian và suy luận manh mối di truyền, phù hợp khi người chơi muốn tạm dừng chiến đấu để chạy một ván điều tra xã giao thuần trinh thám."
        },
        {
          "order": "15",
          "name": "Huynh Đệ",
          "category": "Giai đoạn giữa-cuối",
          "summary": "Phụ bản ác mộng trang viên trên đại lục Satie. Hình tộc, luyện kim thuật, thân thể xác sống hóa và chân tướng anh em nuôi tạo thành trục chính; người chơi có thể can dự với tư cách người bị kẹt thêm hoặc điều tra viên bên ngoài, phù hợp cho dark fantasy nặng nề và câu đố thân phận."
        },
        {
          "order": "16",
          "name": "Tranh Đoạt Áo Choàng",
          "category": "Giai đoạn giữa-cuối",
          "summary": "Hỗn chiến tự do bảy người trong đô thị siêu anh hùng. Người chơi có thể giao dịch tài nguyên với Mr. Freeze, Two-Face, băng đảng hoặc phản anh hùng, cũng có thể trực tiếp tranh đoạt áo choàng; phù hợp cho khu đô thị mở, liên minh tạm thời, đâm sau lưng và trao đổi lợi ích đa phe."
        },
        {
          "order": "17",
          "name": "Xâm Nhập Tế Bào Não",
          "category": "Giai đoạn giữa-cuối",
          "summary": "Phụ bản không gian tâm lý nơi tổ đội tiến vào thế giới trong não mục tiêu. Logic cảnh do ký ức, sang chấn và biểu tượng tiềm thức thúc đẩy; phù hợp với thị giác siêu thực, mảnh vỡ nhân cách, mê cung tinh thần và lối chơi “hiểu mục tiêu trước khi tìm lối ra”."
        },
        {
          "order": "18",
          "name": "Chương South Park",
          "category": "Giai đoạn giữa-cuối",
          "summary": "Phụ bản sinh tồn ác mộng phong cách hoạt hình giễu nhại. Tai biến chuột lang, sáo Pan trừ ma, quy tắc phi lý và hài đen song hành; phù hợp để chen hài kịch hoang đường vào mạch kinh dị, đồng thời giữ chạy trốn rủi ro cao và phần thưởng ẩn."
        },
        {
          "order": "19",
          "name": "Điên Phong Tranh Bá S1 · Trận Côn Trùng",
          "category": "Tuyến giải đấu mùa 1",
          "summary": "Giai đoạn vòng loại S1, đấu trường 1v1v1 ngẫu nhiên hàng vạn người. Phù hợp cho lần đầu người chơi tham gia giải toàn server; trọng tâm là nhanh chóng nhận diện đối thủ, tận dụng bản đồ ngẫu nhiên và giành suất thăng cấp trong hỗn chiến."
        },
        {
          "order": "20",
          "name": "Điên Phong Tranh Bá S1 · Trận Kén",
          "category": "Tuyến giải đấu mùa 1",
          "summary": "Giai đoạn vòng phục đấu S1, loại trực tiếp một lần thua kèm nhánh hồi sinh bại giả. Trận đấu bắt đầu bị livestream soi xét, bảng cường giả dần thành hình; phù hợp để đẩy danh tiếng người chơi, tuyến túc địch và thu thập tình báo trước trận."
        },
        {
          "order": "21",
          "name": "Điên Phong Tranh Bá S1 · Trận Bướm",
          "category": "Tuyến giải đấu mùa 1",
          "summary": "Giai đoạn top 100 S1, một trận định sống chết và bảng đối chiến được công bố trước. Phù hợp để tập trung thể hiện chuẩn bị chiến đấu, huấn luyện nhắm đích, tâm lý chiến và áp lực dư luận trước trận; thắng thua sẽ ảnh hưởng rõ đến vị thế giải đấu về sau."
        },
        {
          "order": "22",
          "name": "Điên Phong Tranh Bá S1 · Chung Kết",
          "category": "Chung cuộc tuyến giải đấu mùa 1",
          "summary": "Đại loạn đấu đô thị chung kết S1. Năm mươi người chơi đỉnh cấp chém giết cùng sân, đồng thời có thể kích nổ phái sinh giả xâm nhập và các dị thường cấp cao; phù hợp làm cao trào tuyến giải đấu mùa 1 hoặc nút chuyển thế giới quan từ thi đấu sang âm mưu hệ thống."
        },
        {
          "order": "23",
          "name": "Bệnh Viện Bị Nguyền Rủa",
          "category": "Ác mộng giai đoạn giữa-cuối",
          "summary": "Phụ bản thoát khỏi Bệnh viện Công lập hạt Cedar. Nguyên tác có cấu trúc nhập thân và đơn nhân; khi vận hành nên để người chơi trở thành ý thức phụ, nhân viên ca đêm hoặc kẻ xâm nhập xuyên giới. Trọng tâm là vùng đất bị nguyền, tội ác của viện trưởng và thoát hiểm kiểu ghép mảnh."
        },
        {
          "order": "24",
          "name": "Đảo Ju Ma",
          "category": "Ác mộng giai đoạn giữa-cuối",
          "summary": "Đảo ác mộng sinh tồn tổ đội. Truyền thuyết hải tặc, nguyền rủa hòn đảo, địa hình ác liệt và thăm dò nguy hiểm cao đan xen; phù hợp khi người chơi đã quen hệ thống và muốn thử thách sinh tồn dài hơi, tiêu hao tài nguyên và bí ẩn đảo lớn."
        },
        {
          "order": "25",
          "name": "Chương Cao Thủ Tuyệt Thế",
          "category": "Thi đấu đặc biệt",
          "summary": "Phụ bản võ hiệp dạng đối quyết BOSS với quy tắc đơn trận. Trang bị và kỹ năng bị khóa chết, thắng thua phụ thuộc rất nhiều vào “độ thời thượng”, khí thế lời thoại và phản ứng tại chỗ; phù hợp làm thử thách đặc biệt ngắn gọn hoặc chen vào giữa các vòng giải đấu."
        },
        {
          "order": "26",
          "name": "Ta, Joker",
          "category": "Tổ đội giai đoạn giữa-cuối",
          "summary": "Phụ bản tổ đội vũ trụ song song Gotham hắc ám. Người chơi nhập thân vào ác nhân hồi sinh, chạy trốn và phản kích dưới livestream toàn thành cùng sự thống trị thần quyền của The Bruce; phù hợp cho phản địa đàng siêu anh hùng, nhập vai thân phận và nổi dậy trong đô thị."
        },
        {
          "order": "27",
          "name": "Công Ty Điện Lực Mãnh Quỷ",
          "category": "Tổ đội giai đoạn cuối",
          "summary": "Phụ bản doanh nghiệp năng lượng Vương quốc Quái vật. Nhà hù dọa, phát điện bằng năng lượng sợ hãi, hệ thống quản trị công ty quái vật và manh mối V1-Chiến Thần song hành; phù hợp cho xâm nhập cơ sở, châm biếm doanh nghiệp, quần tượng nhân viên quái vật và kích hoạt Lý Thế Giới về sau."
        },
        {
          "order": "28",
          "name": "Lý Thế Giới",
          "category": "Hậu thiết ẩn",
          "summary": "Không gian dữ liệu tầng đáy của trò chơi, không nên dùng như phụ bản ngẫu nhiên thông thường. Phù hợp mở sau Công Ty Điện Lực Mãnh Quỷ, dị thường hệ thống, tiếp xúc phái sinh giả hoặc đạo cụ then chốt; dùng để hé lộ hậu trường biểu thế giới, phe Root và quy tắc dữ liệu cấp cao."
        },
        {
          "order": "29",
          "name": "Hoang Dã Cầu Độc",
          "category": "Ác mộng giai đoạn cuối",
          "summary": "Phụ bản show sinh tồn đảo hoang ở Địa Cầu thứ tư. Bề mặt là sinh tồn hoang dã và khủng hoảng độc vật, tầng đáy có cải tạo sinh thái tương lai và thiết lập “van an toàn”; người chơi nên vào với tư cách khách mời đặc biệt bổ sung hoặc thí sinh song song."
        },
        {
          "order": "30",
          "name": "Đồng Dao Kinh Dị Và Cổ Thần Giữ Ma",
          "category": "Tổ đội giai đoạn cuối",
          "summary": "Phụ bản tổ đội tự sự hai tầng. Đội thường đi tuyến nổi đồng dao quái đàm và kho báu hải tặc, ám tuyến liên quan Phong Bất Giác dính tới giao dịch giữa Triện Hiệt Tôn và Điện Y Vương; phù hợp cho nhiều đội chạy song song, hợp lưu manh mối và BOSS ẩn."
        },
        {
          "order": "31",
          "name": "Chương Hậu Cung",
          "category": "Tổ đội giai đoạn cuối",
          "summary": "Sandbox huyền huyễn thành Hậu Cung của thế giới Thánh Nguyên. Bề mặt là thưởng hoa tuyển mỹ nhân và tin đồn thành chủ, thực tế liên quan âm mưu chính biến, thế giới Thiên Thư, kỹ thuật sandbox của Root và chiến đấu cấp cao; phù hợp cho đô thị mở và can dự nhiều tuyến phe phái."
        },
        {
          "order": "32",
          "name": "Bưu Tá Ma",
          "category": "Ác mộng giai đoạn cuối",
          "summary": "Phụ bản đưa thư trong thị trấn sương mù dày. Nguyên tác là bài kiểm tra quyền sinh tồn khi Phong Bất Giác nhập vào Dave; khi vận hành, người chơi có thể là người thử nghiệm phụ, ý thức song song hoặc ứng viên bưu cục. Trọng tâm là nhiệm vụ thường nhật dần lộ ra chân tướng tàn khốc."
        },
        {
          "order": "33",
          "name": "Giải Cứu Chung Cực",
          "category": "Tuyến SCP giai đoạn cuối",
          "summary": "Phụ bản cơ sở đồng nhân SCP Foundation. Khu nghiên cứu xuyên chiều dưới lòng đất có tầng lớp phức tạp, vật thu dụng dày đặc; phù hợp cho cứu viện, đào thoát, thăm dò cơ sở và tai nạn dây chuyền vật dị thường. Không trộn thiết lập với phụ bản SCP khác."
        },
        {
          "order": "34",
          "name": "Điên Phong Tranh Bá S2 · Anh Kiệt Tụ Hội",
          "category": "Tuyến giải đấu mùa 2",
          "summary": "Giai đoạn vòng loại S2: sau khi đội năm người đăng ký sẽ tiến vào chiến đội ngẫu nhiên 4v4. Phù hợp để đẩy người chơi vào thi đấu tổ đội chín muồi; trọng tâm là vị trí luân phiên, bản đồ kịch bản ngẫu nhiên và phối hợp chiến thuật tổ đội."
        },
        {
          "order": "35",
          "name": "Điên Phong Tranh Bá S2 · Huyết Chiến Tứ Giới",
          "category": "Tuyến giải đấu mùa 2",
          "summary": "Giai đoạn phục đấu S2, chiến trường Tứ Giới, giao phong người chơi đỉnh cấp và ám tuyến phái sinh giả đan xen. Phù hợp để nâng cường độ giải đấu, sắp xếp mục tiêu xuyên bản đồ, đối cục cường giả, nhánh bắt cóc và âm mưu ngoài giải."
        },
        {
          "order": "36",
          "name": "Điên Phong Tranh Bá S2 · Chư Thần Hoàng Hôn",
          "category": "Chung cuộc tuyến giải đấu mùa 2",
          "summary": "Giai đoạn chung kết S2, cũng là bản nâng cấp của sự kiện dị thường S1. Phù hợp làm cao trào chính tuyến cấp cao, có thể nối Địa Ngục Tiền Tuyến, Phế Sài Liên Minh, Trật Tự, Chiến Quốc và các đội mạnh khác, đồng thời đưa Đoạt Linh, Linh Vương Quốc và xung đột chung cuộc quy mô lớn vào sân."
        },
        {
          "order": "37",
          "name": "Thí Nghiệm Cực Hạn",
          "category": "Tuyến SCP giai đoạn cuối",
          "summary": "Phụ bản thí nghiệm ác mộng đồng nhân SCP Foundation. Người chơi nên vào với tư cách vật thí nghiệm phụ hoặc biến quan sát; cốt lõi là quy tắc vật thu dụng, đào thoát khỏi cơ sở thí nghiệm và liên động dị thường. Cần giữ độc lập với Giải Cứu Chung Cực."
        },
        {
          "order": "38",
          "name": "Liên Minh Vũ Trụ Siêu Anh Hùng",
          "category": "Nhánh siêu anh hùng giai đoạn cuối",
          "summary": "Phụ bản khủng hoảng đa nguyên của Liên Minh Siêu Anh Hùng Vũ Trụ. Tổ chức anh hùng, hội đồng tối cao, ký túc xá an toàn và tuyến siêu phản diện cùng dựng sân khấu; phù hợp cho cứu viện tinh tế, chính trị siêu anh hùng và chiến đấu quy cách cao."
        },
        {
          "order": "39",
          "name": "Canh Bạc Tàu Nhã Ca",
          "category": "Nhánh hiện thực giai đoạn cuối",
          "summary": "Canh bạc trên du thuyền hạng sang ngoài khơi. Người tham gia đeo mặt nạ, thân phận thành bí ẩn; lối chơi gồm mini game cờ bạc, tư duy điên cuồng và bí mật của các ứng viên, phù hợp cho nhánh hiện thực, đấu trí tâm lý và ván xã giao rủi ro cao."
        },
        {
          "order": "40",
          "name": "Ký Ức Mùa Hè",
          "category": "Tổ đội giai đoạn cuối",
          "summary": "Phụ bản quái đàm họp lớp học đường. Thăm dò trường học ban đêm và ảo cảnh thảm án ban ngày soi chiếu lẫn nhau; cốt lõi là nhìn thấu trò lừa song hồn và cách thông quan ẩn của Vũ Chi Ảnh, phù hợp cho hồi ức cảm xúc, giải đố và phối hợp tổ đội."
        },
        {
          "order": "41",
          "name": "Thế Giới Không Có Trò Chơi",
          "category": "Khoa học viễn tưởng giai đoạn cuối",
          "summary": "Phụ bản khoa học viễn tưởng phản địa đàng do trí tuệ nhân tạo PTA thống trị. Người chơi nên tham gia với tư cách binh sĩ tù binh bổ sung, biến số Tri Dược giả hoặc thành viên đội đột kích; trọng tâm là thế giới quan CG, xâm nhập cứu viện, khống chế tư tưởng và hành động quân kháng chiến."
        },
        {
          "order": "42",
          "name": "Trở Lại Đảo Ju Ma",
          "category": "Tuyến hải tặc giai đoạn cuối",
          "summary": "Phụ bản hải hành hải tặc và thăm dò tàn tích đảo cũ. Tầm bảo, nguyền rủa, vấn đề còn sót lại của Đảo Ju Ma cũ và ngoại giao thế lực cao duy cùng thúc đẩy; phù hợp nối tiếp Đảo Ju Ma, cũng có thể làm đại mạo hiểm hải tặc độc lập."
        },
        {
          "order": "43",
          "name": "Kiếm Thần Mỉm Cười",
          "category": "Sandbox thi đấu giai đoạn cuối",
          "summary": "Sandbox võ hiệp loạn đấu tổ hợp. Án mạng khách điếm, tranh đoạt kiếm phổ, Kayo Shinji, Vương Cùng, Lâm Nhan và nhiều phe người chơi đan xen; phù hợp cho lộ tuyến mở, liên minh tạm thời, tranh cướp manh mối và đấu trí PvP cường độ cao."
        }
      ]
    },
    "dragon": {
      "key": "\u9F99\u65CF\u526F\u672C",
      "title": "Chương Long Tộc",
      "icon": "ri-sword-line",
      "entries": [
        {
          "order": "01",
          "name": "Long Tộc I · Chương Nam Kinh",
          "category": "Phần I: “Bình Minh Rực Lửa”",
          "prerequisite": "Không",
          "location": "Nam Kinh",
          "summary": "Lộ Minh Phi nhận lời mời từ Học viện Cassell, hoàn tất phỏng vấn ở khách sạn Regent, rồi trải qua thất bại tỏ tình ở rạp chiếu của văn học xã; cuối cùng cậu chấp nhận nhập học và rời Nam Kinh. Phù hợp làm điểm khởi đầu cho chính tuyến Long Tộc và sự can dự của người chơi."
        },
        {
          "order": "02",
          "name": "Long Tộc I · Chương Chicago",
          "category": "Phần I: “Bình Minh Rực Lửa”",
          "prerequisite": "Long Tộc I · Chương Nam Kinh",
          "location": "Chicago",
          "summary": "Lộ Minh Phi lần đầu tới Chicago, tìm chuyến tàu CC1000 không tồn tại trên bảng giờ công khai ở nhà ga, quen Fingel, và lần đầu chạm tới chân tướng về cậu bé Hoàng Kim Đồng cùng học viện đồ long."
        },
        {
          "order": "03",
          "name": "Long Tộc I · Chương Học viện Cassell",
          "category": "Phần I: “Bình Minh Rực Lửa”",
          "prerequisite": "Long Tộc I · Chương Chicago",
          "location": "Học viện Cassell",
          "summary": "Lộ Minh Phi hoàn tất thực chứng nhập học, Ngày Tự Do và kỳ thi 3E; kế hoạch Quỳ Môn, xâm nhập học viện, Constantine thức tỉnh và tổ đội kế hoạch Thanh Đồng đồng thời triển khai trên tuyến học viện."
        },
        {
          "order": "04",
          "name": "Long Tộc I · Chương Tam Hiệp",
          "category": "Phần I: “Bình Minh Rực Lửa”",
          "prerequisite": "Long Tộc I · Chương Học viện Cassell",
          "location": "Tam Hiệp",
          "summary": "Tàu Moniach tiến sâu vào Thanh Đồng Thành dưới Trường Giang để truy sát Norton. Nono gặp nguy, thân phận Lão Đường bị vạch trần, và giao dịch đầu tiên giữa Lộ Minh Phi với Lộ Minh Trạch cùng tạo thành chung cuộc của “Bình Minh Rực Lửa”."
        },
        {
          "order": "05",
          "name": "Long Tộc II · Chương Nam Kinh",
          "category": "Phần II: “Đôi Đồng Tử Của Người Điếu Vong”",
          "prerequisite": "Long Tộc I · Chương Tam Hiệp",
          "location": "Nam Kinh",
          "summary": "Lộ Minh Phi về quê nghỉ hè; tài liệu cấp SS bị đánh cắp trong sự kiện sập ga Nam, vụ án cũ của Sở Tử Hàng, buổi tụ họp của Trần Văn Văn và lệnh triệu hồi khẩn cấp của học viện đan xen."
        },
        {
          "order": "06",
          "name": "Long Tộc II · Chương Chicago",
          "category": "Phần II: “Đôi Đồng Tử Của Người Điếu Vong”",
          "prerequisite": "Long Tộc II · Chương Nam Kinh",
          "location": "Chicago",
          "summary": "Đình công đường sắt khiến các học sinh kẹt lại ở Chicago, Hạ Di gia nhập đội; đấu giá Thất Tông Tội, sự cố Rắn Trung Đình, Sở Tử Hàng bạo huyết và hội đồng quản trị luận tội Angers lần lượt bùng nổ."
        },
        {
          "order": "07",
          "name": "Long Tộc II · Chương Bắc Kinh",
          "category": "Phần II: “Đôi Đồng Tử Của Người Điếu Vong”",
          "prerequisite": "Long Tộc II · Chương Chicago",
          "location": "Bắc Kinh",
          "summary": "Mọi người tiến vào Nibelungen dưới tàu điện ngầm Bắc Kinh để thảo phạt Vua Đại Địa Và Núi. Fenrir, chân thân Hạ Di, bạo huyết cực hạn của Sở Tử Hàng và khế ước lần hai của Lộ Minh Phi hội tụ ở chung cuộc."
        },
        {
          "order": "08",
          "name": "Long Tộc III · Chương Cảng vô danh Siberia",
          "category": "Phần III: “Thủy Triều Trăng Đen”",
          "prerequisite": "Long Tộc II · Chương Bắc Kinh",
          "location": "Cảng vô danh Siberia",
          "summary": "Tiền truyện Cảng Thiên Nga Đen. Số Không và Renata bỏ trốn giữa thí nghiệm của Herzog, cảng bị hủy diệt và tàu Lenin xuôi nam; đặt căn nguyên cho Thánh Hài Bạch Vương, rãnh biển Nhật Bản và thân phận của Zero."
        },
        {
          "order": "09",
          "name": "Long Tộc III · Chương Thần táng sở Rãnh Nhật Bản",
          "category": "Phần III: “Thủy Triều Trăng Đen”",
          "prerequisite": "Long Tộc III · Chương Cảng vô danh Siberia",
          "location": "Thần táng sở Rãnh Nhật Bản",
          "summary": "Tổ ba người Cassell thực hiện kế hoạch Long Uyên, lặn xuống Thần táng sở Rãnh Nhật Bản và cho nổ Long Thành; Erii ra tay cứu viện, triều người cá Atami và cuộc phản loạn của phân bộ Nhật Bản đồng thời leo thang."
        },
        {
          "order": "10",
          "name": "Long Tộc III · Chương Chizuru",
          "category": "Phần III: “Thủy Triều Trăng Đen”",
          "prerequisite": "Long Tộc III · Chương Thần táng sở Rãnh Nhật Bản",
          "location": "Chizuru",
          "summary": "Tổ ba người bị truy nã sau khi lén lên bờ, đi tới cảng an toàn của học viện đã sớm bị hủy bỏ, rồi tìm cách phá vòng vây tại quán net Mambo và trước sự vây bắt của băng bạo tẩu Akazonae."
        },
        {
          "order": "11",
          "name": "Long Tộc III · Chương Takamagahara Kabukicho",
          "category": "Phần III: “Thủy Triều Trăng Đen”",
          "prerequisite": "Long Tộc III · Chương Chizuru",
          "location": "Takamagahara Kabukicho",
          "summary": "Tổ ba người ẩn thân tại câu lạc bộ host Takamagahara ở Kabukicho, lấy thân phận host để chuẩn bị phản kích và đêm thám Genji Heavy Industries, dần chạm tới bí mật của Xà Kỳ Bát Gia, Hoàng và huyết duệ Bạch Vương."
        },
        {
          "order": "12",
          "name": "Long Tộc III · Chương Tamamo-no-Mae",
          "category": "Phần III: “Thủy Triều Trăng Đen”",
          "prerequisite": "Long Tộc III · Chương Takamagahara Kabukicho",
          "location": "Tamamo-no-Mae",
          "summary": "Angers công khai tới Nhật, đàm phán và quyết đấu với học sinh cũ Inuyama Ga tại Tamamo-no-Mae, trực diện vạch trần bí mật huyết duệ Bạch Vương; Học viện Cassell và Xà Kỳ Bát Gia chính thức đoạn tuyệt."
        },
        {
          "order": "13",
          "name": "Long Tộc III · Chương Gokurakukan Osaka",
          "category": "Phần III: “Thủy Triều Trăng Đen”",
          "prerequisite": "Long Tộc III · Chương Tamamo-no-Mae",
          "location": "Gokurakukan Osaka",
          "summary": "Minamoto Chisei dẫn Cục Thi Hành đột kích Gokurakukan, tổng bộ Osaka của Mãnh Quỷ Chúng; cuộc thanh trừ xoay quanh Sakurai Kogure, Vương Tướng và chiến tranh hai phái, trong khi nguy cơ Bạch Vương hồi sinh thật sự vẫn âm thầm thúc đẩy sau màn."
        },
        {
          "order": "14",
          "name": "Long Tộc III · Chương Khách sạn tình nhân",
          "category": "Phần III: “Thủy Triều Trăng Đen”",
          "prerequisite": "Long Tộc III · Chương Gokurakukan Osaka",
          "location": "Khách sạn tình nhân",
          "summary": "Lộ Minh Phi đưa Erii bỏ nhà trốn tới khách sạn tình nhân; đội phía sau thúc đẩy “Tokyo Love Story”, trong khi số phận Erii với tư cách vật chứa Bạch Vương đang tiến sát bước ngoặt."
        },
        {
          "order": "15",
          "name": "Long Tộc III · Chương Tháp Tokyo",
          "category": "Phần III: “Thủy Triều Trăng Đen”",
          "prerequisite": "Long Tộc III · Chương Khách sạn tình nhân",
          "location": "Tháp Tokyo",
          "summary": "Vương Tướng, Tachibana Masamune, Minamoto Chisei và Kazama Ruri cùng tụ ở Tháp Tokyo. Kagemusha, tử thị hình rồng, cái chết của Sakura và chân tướng hai anh em đẩy mọi tuyến về Giếng Đỏ."
        },
        {
          "order": "16",
          "name": "Long Tộc III · Chương Giếng Đỏ Tàng Hài",
          "category": "Phần III: “Thủy Triều Trăng Đen”",
          "prerequisite": "Long Tộc III · Chương Tháp Tokyo",
          "location": "Giếng Đỏ Tàng Hài",
          "summary": "Chung cuộc Giếng Đỏ hội tụ quyết đấu anh em Genji, Herzog lật bài, Erii chết và Bạch Vương thức tỉnh; Lộ Minh Trạch mượn thân Lộ Minh Phi phối hợp “Thiên Khiển” tru sát tân Bạch Vương."
        },
        {
          "order": "17",
          "name": "Long Tộc III · Vĩ thanh",
          "category": "Phần III: “Thủy Triều Trăng Đen”",
          "prerequisite": "Long Tộc III · Chương Giếng Đỏ Tàng Hài",
          "location": "Tokyo",
          "summary": "Phần khắc phục sau thảm biến Tokyo và show chia tay Takamagahara. Di vật của Erii, dư ba anh em Genji, bí ẩn đao gãy của Sở Tử Hàng và khủng hoảng “Vực Sâu Odin” cùng tạo thành kết thúc và chuyển màn."
        },
        {
          "order": "18",
          "name": "Long Tộc IV · Chương Vực Odin",
          "category": "Phần IV: “Vực Sâu Odin”",
          "prerequisite": "Long Tộc III · Vĩ thanh",
          "location": "Vực Odin",
          "summary": "Sở Tử Hàng lên tàu YAMAL ở biển Greenland để điều tra tuyến hải trình dị thường. Ảnh đảo chết phản chiếu, mất kiểm soát trên tàu và sơ tán người sống sót tạo thành nửa đầu đoạn mở màn phương bắc."
        },
        {
          "order": "19",
          "name": "Long Tộc IV · Chương Đảo chết Avalon",
          "category": "Phần IV: “Vực Sâu Odin”",
          "prerequisite": "Long Tộc IV · Chương Vực Odin",
          "location": "Avalon · Đảo chết",
          "summary": "Sở Tử Hàng tiến vào Avalon, yểm hộ rút lui giữa lăng mộ, đại thụ và bờ biển cháy; cuối cùng ở lại nghênh chiến Odin áo trắng và biến mất khỏi ghi chép thế giới."
        },
        {
          "order": "20",
          "name": "Long Tộc IV · Chương Rio de Janeiro",
          "category": "Phần IV: “Vực Sâu Odin”",
          "prerequisite": "Long Tộc IV · Chương Đảo chết Avalon",
          "location": "Rio de Janeiro",
          "summary": "Lộ Minh Phi tham gia hành động lễ hội Carnival Rio, truy bắt hybrid mất kiểm soát “Vũ Vương” lây nhiễm đám đông bằng vũ đạo, rồi sống sót sau cú rơi từ mái nhà."
        },
        {
          "order": "21",
          "name": "Long Tộc IV · Chương Chicago và Học viện Cassell",
          "category": "Phần IV: “Vực Sâu Odin”",
          "prerequisite": "Long Tộc IV · Chương Rio de Janeiro",
          "location": "Chicago · Học viện Cassell",
          "summary": "Sau khi về trường, Lộ Minh Phi phát hiện Sở Tử Hàng đã bị xóa khỏi hồ sơ, ký ức và lịch sử Lionheart Society; sau khi xác minh thất bại, cậu tới Malta tìm Nono."
        },
        {
          "order": "22",
          "name": "Long Tộc IV · Chương Học viện Golden Iris Malta",
          "category": "Phần IV: “Vực Sâu Odin”",
          "prerequisite": "Long Tộc IV · Chương Chicago và Học viện Cassell",
          "location": "Malta · Đảo Filfla / Học viện Golden Iris",
          "summary": "Lộ Minh Phi lẻn vào Học viện Golden Iris cầu viện Nono; Fingel mang tin long cốt bị đánh cắp và lệnh truy nã, ba người quyết định trở lại Nam Kinh để truy tra Sở Tử Hàng."
        },
        {
          "order": "23",
          "name": "Long Tộc IV · Chương Nguyên lão tiếp quản Học viện Cassell",
          "category": "Phần IV: “Vực Sâu Odin”",
          "prerequisite": "Long Tộc IV · Chương Học viện Golden Iris Malta",
          "location": "Học viện Cassell",
          "summary": "Sau khi long cốt bị đánh cắp và Angers trọng thương, các nguyên lão Mật Đảng tiếp quản học viện; phó hiệu trưởng bí mật phái Fingel bảo vệ Lộ Minh Phi, Caesar truy tra phong tỏa tế đàn."
        },
        {
          "order": "24",
          "name": "Long Tộc IV · Chương Trung học Sĩ Lan Nam Kinh",
          "category": "Phần IV: “Vực Sâu Odin”",
          "prerequisite": "Long Tộc IV · Chương Nguyên lão tiếp quản Học viện Cassell",
          "location": "Nam Kinh · Trung học Sĩ Lan",
          "summary": "Ba người trở về Nam Kinh để chứng minh Sở Tử Hàng từng tồn tại. Thực tại bị viết lại biến Lộ Minh Phi thành truyền kỳ học đường, còn Lộ Minh Trạch đưa ra lựa chọn ở lại hưởng đời người bình thường."
        },
        {
          "order": "25",
          "name": "Long Tộc IV · Chương tuyến Tô Tiểu Nghiên Nam Kinh",
          "category": "Phần IV: “Vực Sâu Odin”",
          "prerequisite": "Long Tộc IV · Chương Trung học Sĩ Lan Nam Kinh",
          "location": "Nam Kinh · Nhà cũ Sở Tử Hàng / Bệnh viện Thánh Tâm Nhân Ái",
          "summary": "Lộ Minh Phi và Nono đêm thám nhà cũ của Sở Tử Hàng và tìm được Tô Tiểu Nghiên; nàng khăng khăng nói mình chưa từng sinh con, lời chứng của mẹ nàng cũng đã bị viết lại."
        },
        {
          "order": "26",
          "name": "Long Tộc IV · Chương điều tra hồ sơ cũ Nam Kinh",
          "category": "Phần IV: “Vực Sâu Odin”",
          "prerequisite": "Long Tộc IV · Chương tuyến Tô Tiểu Nghiên Nam Kinh",
          "location": "Nam Kinh · Thư viện thành phố / Xưởng cũ Sở Thiên Kiêu",
          "summary": "Báo cũ hé lộ vụ tai nạn thay thế của cha con họ Lộc; Nono xuống tầng hầm xưởng cũ của Sở Thiên Kiêu để profiling đời người Watcher, rồi bị trận lũ dị thường xóa dấu vết."
        },
        {
          "order": "27",
          "name": "Long Tộc IV · Chương giấc mơ bệnh viện tâm thần",
          "category": "Phần IV: “Vực Sâu Odin”",
          "prerequisite": "Long Tộc IV · Chương điều tra hồ sơ cũ Nam Kinh",
          "location": "Nam Kinh · Bệnh viện tâm thần / Cao tốc trong mơ",
          "summary": "Sau khi bị thu nhận điều trị, Lộ Minh Phi nhiều lần Load “Ánh sáng Gungnir”, thử thay đổi kết cục Nono tất chết qua hàng chục vòng mộng chiến."
        },
        {
          "order": "28",
          "name": "Long Tộc IV · Chương bạn học Nam Kinh viết lại đời người",
          "category": "Phần IV: “Vực Sâu Odin”",
          "prerequisite": "Long Tộc IV · Chương giấc mơ bệnh viện tâm thần",
          "location": "Nam Kinh · Vòng bạn học / CBD",
          "summary": "Thiệu công tử, Tô Hiểu Tường và những người khác phô bày tuổi trẻ chung đã bị viết lại; Nono từ chối mật báo cho Caesar, Lộ Minh Phi cũng từ chối cuộc đời yên ổn được sắp đặt sẵn."
        },
        {
          "order": "29",
          "name": "Long Tộc IV · Chương Nibelungen cao tốc đêm mưa Nam Kinh",
          "category": "Phần IV: “Vực Sâu Odin”",
          "prerequisite": "Long Tộc IV · Chương bạn học Nam Kinh viết lại đời người",
          "location": "Nam Kinh · Nibelungen cao tốc đêm mưa",
          "summary": "Siêu bão mưa phong tỏa Nam Kinh; Maybach, trạm thu phí, khu công nghiệp nặng và tử thị mặt bạc tạo thành Nibelungen khổng lồ; Lộ Minh Phi và Fingel chính diện phó chiến."
        },
        {
          "order": "30",
          "name": "Long Tộc IV · Chương Nhà thợ săn và rạp chiếu nửa đêm",
          "category": "Phần IV: “Vực Sâu Odin”",
          "prerequisite": "Long Tộc IV · Chương Nibelungen cao tốc đêm mưa Nam Kinh",
          "location": "Nam Kinh · Nhà thợ săn / Rạp chiếu nửa đêm",
          "summary": "Lộ Minh Phi và Nono tìm được căn cứ canh giữ của Sở Thiên Kiêu, chờ nửa đêm trong CBD không người; Gungnir xuyên qua màn chiếu rạp phim, chứng minh trốn tránh không thể thoát khỏi vận mệnh."
        },
        {
          "order": "31",
          "name": "Long Tộc IV · Chương chung cuộc Bệnh viện Thánh Tâm Nhân Ái Nam Kinh",
          "category": "Phần IV: “Vực Sâu Odin”",
          "prerequisite": "Long Tộc IV · Chương Nhà thợ săn và rạp chiếu nửa đêm",
          "location": "Nam Kinh · Bệnh viện Thánh Tâm Nhân Ái",
          "summary": "Odin xâm nhập bệnh viện truy sát Nono; Lộ Minh Phi lấy thân chặn Gungnir và hoàn tất giao dịch cuối cùng, sau khi dung hợp hoàn toàn liền khai chiến với Odin."
        },
        {
          "order": "32",
          "name": "Long Tộc IV · Chương vĩ thanh cao tốc đô thị Nam Kinh",
          "category": "Phần IV: “Vực Sâu Odin”",
          "prerequisite": "Long Tộc IV · Chương chung cuộc Bệnh viện Thánh Tâm Nhân Ái Nam Kinh",
          "location": "Nam Kinh · Cao tốc đô thị",
          "summary": "Fingel dẫn dụ tử thị đi trên cao tốc, Shutoku Mai hiện thân chi viện, Murasame hiển hóa thành Minh Sát Viêm Ma Đao; chính văn tạm dừng khi hai chiến tuyến chung cuộc đều chưa phân thắng bại."
        }
      ]
    }
,
    amber: {
      key: '\u7425\u73C0\u4E4B\u5251\u526F\u672C',
      title: 'Kiếm Hổ Phách',
      icon: 'ri-sword-fill',
      entries: (() => {
        const volumes = [
  {
    "category": "Quyển 1《Chiến Tranh Hoa Hồng Đen》",
    "chapters": [
      "Chương Đêm Buchi",
      "Chương Đột phá Rừng Đen",
      "Chương Hầm mộ Thanh Thôn",
      "Chương Đột phá Buchi",
      "Chương Đường núi Xavier",
      "Chương Thành Ridenburg thất thủ"
    ]
  },
  {
    "category": "Quyển 2《Vương Quốc Bụi Phủ》",
    "chapters": [
      "Chương Đột phá Bragas",
      "Chương Bạch Kỵ Sĩ Eberton",
      "Chương Yêu Tinh Hương và Thung Lũng Thánh Giả",
      "Chương Thành lập Đoàn Lính Đánh Thuê",
      "Chương Đêm Đấu Giá Trường",
      "Chương Chablis gia nhập đoàn",
      "Chương Hắc Hỏa tập kích đêm",
      "Chương Tế đàn Trật Tự",
      "Chương Thần Sứ và Phản công",
      "Chương Quyết chiến Balogan",
      "Chương Lập uy Thành Lãnh Sam",
      "Chương Lời ấm áp ở Lục Thôn",
      "Chương Trận chiến Thành Lãnh Sam"
    ]
  },
  {
    "category": "Quyển 3《Vương Quyền Và Tường Vi》",
    "chapters": [
      "Chương Lãnh địa và kết minh Druid",
      "Chương Rừng Người Gấu và phục kích",
      "Chương Mỏ bạc Shavrend",
      "Chương Đấu trường Thiên Mệnh và Thánh sở ngầm",
      "Chương Cơn bão tụ hội",
      "Chương Chuẩn bị chiến tranh Tonigel",
      "Chương Huấn luyện Rừng Đen",
      "Chương Tháp Lục và Chìa khóa Đá",
      "Chương Bầy sói và Tiếng hú trong sương",
      "Chương Bóng Tàn Lụi và Tử chiến Ải núi",
      "Chương Truyền thừa Kẻ Ngốc",
      "Chương Cuộc truy đuổi hẻm núi",
      "Chương Thời khắc cuối cùng ở Valhalla",
      "Chương Chung cuộc Tín Phong Chi Hoàn",
      "Chương Hội chiến sông Griss",
      "Chương Thành phố Cây",
      "Chương Hầm mộ Thiên Đường Nghịch Cảnh",
      "Chương Chuyến đi Amperser",
      "Chương Bão tố Hội nghị Quý tộc",
      "Chương Nội chiến Amperser",
      "Chương Chiến dịch Thánh Bạch",
      "Chương Hòa đàm dưới Vực Sâu",
      "Chương Cánh cửa Lửa và Khúc Cầu Hồn"
    ]
  },
  {
    "category": "Quyển 4《Quỹ Đạo Biến Động》",
    "chapters": [
      "Chương Hậu chiến Amperser",
      "Chương Nguy cơ Yến Bảo và Mật ước phương Bắc",
      "Chương Thương Thiên Thanh nhận chủ",
      "Chương Chuẩn bị chiến tranh lãnh địa và Sứ đoàn Cruz",
      "Chương Chuyển chức Lữ Pháp Sư",
      "Chương Trường lộ tiến lên phương Bắc",
      "Chương Hươu Pha Lê và Khai hóa Yếu tố",
      "Chương Hơi Thở Cuối Cùng · Tháp Pháp Sư",
      "Chương Vũ hội năm xưa",
      "Chương Săn đuổi trên Băng nguyên",
      "Chương Trái tim Rồng và Đá Hình Sao",
      "Chương Thánh điện Kẻ Ngủ Đông và Bình nguyên Cực Địa",
      "Chương Trận chiến Hẻm Trắng",
      "Chương Đại sảnh Xoắn Ốc và Thần thức tỉnh",
      "Chương Phán xét của Thần và Trảm Thần"
    ]
  },
  {
    "category": "Quyển 5《Sân Khấu Phàm Trần》",
    "chapters": [
      "Chương Chuyến đi xa của Xi và Nỗi bi thương Sherman",
      "Chương Quyết chiến Slovaven",
      "Chương Về nguồn Bragas",
      "Chương Thánh chiến bùng nổ và Sứ tiết đoàn",
      "Chương Đế quốc khuấy đục và Jorgendigan",
      "Chương Họa rồng Thị trấn Đá Xám",
      "Chương Long Hậu và Đại Tổ Ong",
      "Chương Cảng Ruen và Hạm đội",
      "Chương Cảng Fatan và Loạn Nữ Vu",
      "Chương Vĩnh Ám giáng lâm và Trận chiến Thánh Hầm",
      "Chương Di sản Thần Dân và Chuẩn bị chiến tranh",
      "Chương Trận chiến Bạch Sư",
      "Chương Quà tặng Bầy Rồng và Chuyến đi Đế quốc",
      "Chương Đêm Trang viên Hàn Lộ",
      "Chương Thoát khỏi Đế đô",
      "Chương Yến tiệc Vườn Tường Vi và Cái chết Nữ hoàng"
    ]
  },
  {
    "category": "Quyển 6《Ngai Vàng Chung Yên》",
    "chapters": [
      "Chương Hắc Nguyệt rơi rụng và Thân thế Roman",
      "Chương Tà Thần giáng lâm và Vùng biển nông",
      "Chương Thuyền đoàn và Chìa khóa Đồng Xanh",
      "Chương Thủy triều Ngàn Năm",
      "Chương Thử luyện Sùng Sơn",
      "Chương Tai họa Nguyên tố và Lời tiễn biệt Hiền giả",
      "Chương Quyết chiến Rồng Hoàng Hôn",
      "Chương Trôi dạt Hắc Lộ và Vào thành Rosalin",
      "Chương Phong vân Rosalin",
      "Chương Thánh kiếm Ngọc Lung và Trận chiến Bến cảng",
      "Chương Hải trình trở về và Mồi lửa mới",
      "Chương Kẻ Vô Danh và Vịnh Hải Tặc",
      "Chương Trận chiến Thánh Hiền và Madara đoạn tuyệt",
      "Chương Màn trướng và Lời tự bạch Nữ hoàng",
      "Chương Lời gửi gắm của Freya và Đêm máu Odos",
      "Chương Vong Linh Bắc tiến và Tauckik",
      "Chương Hải lộ Chúng Nguyệt và Giới Đình Trệ",
      "Chương Giới Đình Trệ và Vĩnh biệt Martha",
      "Chương Đường về và Đêm âm mưu",
      "Chương Về nước và Dẹp loạn",
      "Chương Quyết chiến Mintai và Bán Thần ra đời",
      "Chương Lời thề Song Nhẫn và Tia hy vọng Đăng Bảo",
      "Chương Thần ngã và Vương quốc tái sinh",
      "Chương Đồng minh Thần Thánh và Đêm trước Quyết chiến",
      "Chương Trận chiến Chung Yên và Vĩ thanh"
    ]
  }
];
        const entries = [];
        let prev = 'Không';
        volumes.forEach(vol => {
          vol.chapters.forEach(name => {
            entries.push({
              order: String(entries.length + 1).padStart(2, '0'),
              name,
              category: vol.category,
              prerequisite: prev,
              summary: `Chương tuyến chính thuộc ${vol.category}.`
            });
            prev = name;
          });
        });
        return entries;
      })()
    }
  };

  const FRIGHT_ORIGINAL_THEMES = [
    'Kinh dị', 'Võ hiệp', 'Quái đàm đô thị', 'Huyền huyễn', 'Tây huyễn',
    'Trinh thám', 'Giải đố', 'Khoa học viễn tưởng', 'Thi đấu', 'Sinh tồn', 'Đề tài hỗn hợp'
  ];
  const FRIGHT_ORIGINAL_RANDOM_VALUE = '__random__';

  const escapeScenarioHtml = (value) => String(value ?? '')
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;').replace(/'/g, '&#39;');

  const __SCENARIO_ROMAN_MAP = { 'Ⅰ': '1', 'Ⅱ': '2', 'Ⅲ': '3', 'Ⅳ': '4', 'Ⅴ': '5' };
  const normalizeScenarioKey = (value) => String(value ?? '')
    .trim()
    .replace(/[ⅠⅡⅢⅣⅤ]/g, (m) => __SCENARIO_ROMAN_MAP[m] || m)
    .replace(/\bIV\b/gi, '4').replace(/\bIII\b/gi, '3').replace(/\bII\b/gi, '2').replace(/\bV\b/gi, '5').replace(/\bI\b/gi, '1')
    .replace(/[\s·・:：、，,。.「」『』（）()【】\[\]\{\}~_—-]/g, '')
    .replace(/\u7BC7$/, '')
    .replace(/^chương/i, '')
    .replace(/^\u7425\u73C0\u4E4B\u5251\u7B2C[1-6]\u5377/, '')
    .toLowerCase();

  const SCENARIO_NON_STATUS_SUBKEYS = new Set(['\u6682\u5B58\u526F\u672C', 'Tạm lưu phụ bản']);

  const readScenarioControl = (data, catalog) => {
    const value = data?.\u5F53\u524D\u4E8B\u4EF6?.\u7BC7\u7AE0\u63A7\u5236?.[catalog.key];
    return ['\u5DF2\u6682\u505C', '\u5F85\u5F00\u542F'].includes(value) ? value : '\u8FD0\u884C\u4E2D';
  };
  const scenarioControlPatch = (catalog, value) => ({
    op: 'add', path: `/\u5F53\u524D\u4E8B\u4EF6/\u7BC7\u7AE0\u63A7\u5236/${encodeJsonPointerToken(catalog.key)}`, value
  });

  const readScenarioCatalogState = (data, catalog) => {
    const raw = data?.\u5F53\u524D\u4E8B\u4EF6?.[catalog.key];
    const state = raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : {};
    const normToRawKey = {};
    Object.keys(state).forEach(rawKey => {
      const name = String(rawKey || '').trim();
      if (!name || SCENARIO_NON_STATUS_SUBKEYS.has(name)) return;
      const norm = normalizeScenarioKey(name);
      if (norm && !(norm in normToRawKey)) normToRawKey[norm] = rawKey;
    });
    const statusOf = (entryName) => {
      const exact = String(state?.[entryName] ?? '').trim();
      if (exact) return exact;
      const rawKey = normToRawKey[normalizeScenarioKey(entryName)];
      return rawKey ? String(state?.[rawKey] ?? '').trim() : '';
    };
    const claimedRawKeys = new Set();
    catalog.entries.forEach(entry => {
      if (state?.[entry.name] != null) claimedRawKeys.add(entry.name);
      const rawKey = normToRawKey[normalizeScenarioKey(entry.name)];
      if (rawKey) claimedRawKeys.add(rawKey);
    });
    const catalogRunning = catalog.entries.filter(entry => statusOf(entry.name) === '\u8FDB\u884C\u4E2D').map(entry => entry.name);
    const catalogCompleted = catalog.entries.filter(entry => statusOf(entry.name) === '\u5DF2\u5B8C\u6210').map(entry => entry.name);
    const extraRunning = [], extraCompleted = [];
    Object.entries(state).forEach(([rawKey, status]) => {
      const name = String(rawKey || '').trim();
      if (!name || SCENARIO_NON_STATUS_SUBKEYS.has(name) || claimedRawKeys.has(rawKey)) return;
      const value = String(status || '').trim();
      if (value === '\u8FDB\u884C\u4E2D') extraRunning.push(name);
      else if (value === '\u5DF2\u5B8C\u6210') extraCompleted.push(name);
    });
    const running = catalogRunning.concat(extraRunning);
    const completed = catalogCompleted.concat(extraCompleted);
    const unavailable = new Set(running.concat(completed));
    const control = readScenarioControl(data, catalog);
    return { state, control, paused: control === '\u5DF2\u6682\u505C', statusOf, running, completed, completedSet: new Set(completed), runningSet: new Set(running), next: catalog.entries.find(entry => !unavailable.has(entry.name)) || null };
  };

  const applyScenarioStateUpdates = (state, updates) => {
    const next = (state && typeof state === 'object' && !Array.isArray(state)) ? { ...state } : {};
    const updateNorms = new Set(Object.keys(updates).map(normalizeScenarioKey));
    Object.keys(next).forEach(key => {
      const name = String(key || '').trim();
      if (SCENARIO_NON_STATUS_SUBKEYS.has(name)) return;
      if (!(key in updates) && updateNorms.has(normalizeScenarioKey(key))) delete next[key];
    });
    return Object.assign(next, updates);
  };

  let scenarioControlBusy = false;
  const setScenarioChapterControl = async (kind, name, action) => {
    if (scenarioControlBusy || !['pause', 'resume', 'end'].includes(action)) return;
    const catalog = SCENARIO_CATALOGS[kind];
    const data = fetchLatestMvuData();
    if (!catalog || !getScenarioLedgerKinds(data).includes(kind)) return;
    const state = readScenarioCatalogState(data, catalog);
    if (!state.runningSet.has(name)) { showToast('info', 'Tiến độ chương đã thay đổi, vui lòng mở lại quyển'); return; }
    if ((action === 'pause' && state.paused) || (action === 'resume' && !state.paused)) return;
    const { $ } = getCore();
    const $oldPopup = $(`#${SCRIPT_ID}-popup`);
    const scrollTop = $oldPopup.find(`.scenario-pane[data-pane="${kind}"] .scenario-list`).scrollTop() || 0;
    scenarioControlBusy = true;
    $oldPopup.find('.scenario-chapter-action').prop('disabled', true);
    try {
      const patches = [];
      if (action === 'end') {
        const nextState = applyScenarioStateUpdates(state.state, { [name]: '\u5DF2\u5B8C\u6210' });
        const hasOtherRunning = state.running.some(item => item !== name);
        if (kind === 'fright' && !hasOtherRunning) delete nextState.\u6682\u5B58\u526F\u672C;
        patches.push({ op: 'add', path: `/\u5F53\u524D\u4E8B\u4EF6/${encodeJsonPointerToken(catalog.key)}`, value: nextState });
        patches.push(scenarioControlPatch(catalog, hasOtherRunning ? state.control : '\u5F85\u5F00\u542F'));
      } else {
        patches.push(scenarioControlPatch(catalog, action === 'pause' ? '\u5DF2\u6682\u505C' : '\u8FD0\u884C\u4E2D'));
      }
      if (!await applyMvuPatches(patches)) return;
      refreshStatusBar();
      if ($oldPopup.length) {
        showScenarioLedgerPopup(fetchLatestMvuData());
        const $popup = $(`#${SCRIPT_ID}-popup`);
        $popup.find(`.scenario-tab[data-tab="${kind}"]`).trigger('click');
        $popup.find(`.scenario-pane[data-pane="${kind}"] .scenario-list`).scrollTop(scrollTop);
      }
      showToast('success', action === 'end' ? `Đã kết thúc: ${name}` : (action === 'pause' ? 'Đã tạm dừng chương' : 'Đã tiếp tục chương'));
    } finally {
      scenarioControlBusy = false;
      $(`#${SCRIPT_ID}-popup .scenario-chapter-action`).prop('disabled', false);
    }
  };

  const findScenarioRatingRaw = (rawRatings, scenarioName) => {
    if (rawRatings[scenarioName] != null) return rawRatings[scenarioName];
    const targetNorm = normalizeScenarioKey(scenarioName);
    for (const [key, value] of Object.entries(rawRatings)) {
      if (normalizeScenarioKey(key) === targetNorm) return value;
    }
    return null;
  };

  const readFrightScenarioRating = (data, scenarioName) => {
    const rawRatings = data?.\u5F53\u524D\u4E8B\u4EF6?.\u60CA\u609A\u4E50\u56ED\u526F\u672C\u8BC4\u4EF7;
    if (!rawRatings || typeof rawRatings !== 'object' || Array.isArray(rawRatings)) return null;
    const raw = findScenarioRatingRaw(rawRatings, scenarioName);
    if (!raw) return null;
    const record = typeof raw === 'string' ? { '\u8BC4\u4EF7': raw } : raw;
    if (!record || typeof record !== 'object' || Array.isArray(record)) return null;
    const grade = String(record.\u8BC4\u7EA7 || record.\u7B49\u7EA7 || record.grade || record['Đánh giá cấp'] || '').trim().toUpperCase();
    const result = String(record.\u7ED3\u679C || record.\u7ED3\u7B97\u7ED3\u679C || record.result || record['Kết quả'] || '').trim();
    const main = String(record.\u4E3B\u7EBF || record.\u4E3B\u7EBF\u4EFB\u52A1 || record['Chính tuyến'] || '').trim();
    const side = String(record.\u652F\u7EBF || record.\u652F\u7EBF\u4EFB\u52A1 || record['Nhánh'] || '').trim();
    const hidden = String(record.\u9690\u85CF || record.\u9690\u85CF\u4EFB\u52A1 || record['Ẩn'] || '').trim();
    const comment = String(record.\u8BC4\u8BED || record.\u8BC4\u4EF7 || record.\u603B\u7ED3 || record.comment || record['Nhận xét'] || '').trim();
    if (!grade && !result && !main && !side && !hidden && !comment) return null;
    return { grade, result, main, side, hidden, comment };
  };

  const sendScenarioMessageToChat = (message) => {
    const text = String(message || '').trim();
    if (!text) return false;
    try {
      const targetWin = getCore().window || window;
      const targetDoc = targetWin.document || document;
      const textarea = targetDoc.querySelector('#send_textarea');
      if (!textarea) return false;
      const nativeSetter = Object.getOwnPropertyDescriptor(targetWin.HTMLTextAreaElement?.prototype || HTMLTextAreaElement.prototype, 'value')?.set;
      if (nativeSetter) nativeSetter.call(textarea, text);
      else textarea.value = text;
      textarea.dispatchEvent(new Event('input', { bubbles: true }));
      textarea.dispatchEvent(new Event('change', { bubbles: true }));
      const sendBtn = targetDoc.querySelector('#send_but');
      if (sendBtn && !sendBtn.disabled) {
        sendBtn.click();
      } else {
        textarea.focus();
        textarea.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', code: 'Enter', keyCode: 13, which: 13, bubbles: true, cancelable: true }));
      }
      return true;
    } catch (error) { log.error('Gửi thông điệp khởi động phụ bản thất bại:', error); return false; }
  };

  const buildScenarioStartMessage = (kind, entry) => {
    if (kind === 'fright') return `Đăng nhập Kinh Tủng Lạc Viên, tiến vào phụ bản「${entry.name}」`;
    if (kind === 'amber') return `Bắt đầu chương Kiếm Hổ Phách「${entry.name}」`;
    if (kind === 'sea') return `Bắt đầu chương Quỷ Bí Địa Hải「${entry.name}」`;
    return `Đi tới ${entry.location || 'địa điểm của chương'}, bắt đầu ${entry.name}`;
  };

  const buildFrightOriginalStartMessage = (theme) =>
    `Đăng nhập Kinh Tủng Lạc Viên, chọn phụ bản gốc ngẫu nhiên, chỉ định chủ đề là「${theme}」`;

  const formatScenarioNameList = (names) =>
    (names || []).map(name => translateStatusBarRuntimeText(String(name))).join(', ');

  const sendFrightOriginalScenario = async (theme) => {
    const data = fetchLatestMvuData();
    if (!isUrbanDragonWorldView(data)) return;
    const status = readScenarioCatalogState(data, SCENARIO_CATALOGS.fright);
    if (status.running.length > 0) {
      showToast('warning', `Kinh Tủng Lạc Viên đã có phụ bản đang tiến hành: ${formatScenarioNameList(status.running)}`);
      return;
    }
    const selectedTheme = FRIGHT_ORIGINAL_THEMES.includes(theme) ? theme : FRIGHT_ORIGINAL_THEMES[0];
    const message = buildFrightOriginalStartMessage(selectedTheme);
    if (!await applyMvuPatches([scenarioControlPatch(SCENARIO_CATALOGS.fright, '\u8FD0\u884C\u4E2D')])) return;
    if (!sendScenarioMessageToChat(message)) {
      await applyMvuPatches([scenarioControlPatch(SCENARIO_CATALOGS.fright, status.control)]);
      showToast('warning', 'Gửi chỉ lệnh phụ bản gốc thất bại: không tìm thấy ô nhập chat của Tavern');
      return;
    }
    getCore().$(`#${SCRIPT_ID}-popup`).remove();
    showToast('success', `Đã gửi yêu cầu phụ bản gốc: ${selectedTheme}`);
  };

  const activateScenarioEntry = async (kind, entryName) => {
    const { $ } = getCore();
    const catalog = SCENARIO_CATALOGS[kind];
    const entryIndex = catalog?.entries.findIndex(item => item.name === entryName) ?? -1;
    const entry = entryIndex >= 0 ? catalog.entries[entryIndex] : null;
    const data = fetchLatestMvuData();
    if (!catalog || !entry || !getScenarioLedgerKinds(data).includes(kind)) return;
    const status = readScenarioCatalogState(data, catalog);
    if (status.completedSet.has(entry.name)) { showToast('warning', `「${entry.name}」đã hoàn thành, vui lòng dùng "Thực hiện lại" để quay lui tiến độ`); return; }
    if (status.runningSet.has(entry.name)) { showToast('info', `「${entry.name}」đã ở trạng thái đang tiến hành`); return; }
    if (status.running.length > 0) { showToast('warning', `${catalog.title} đã có hạng mục đang tiến hành: ${formatScenarioNameList(status.running)}`); return; }
    const skipped = catalog.entries.slice(0, entryIndex).filter(item => !status.completedSet.has(item.name));
    const updates = {};
    skipped.forEach(item => { updates[item.name] = '\u5DF2\u5B8C\u6210'; });
    updates[entry.name] = '\u8FDB\u884C\u4E2D';
    const nextState = applyScenarioStateUpdates(status.state, updates);
    const saved = await applyMvuPatches([{ op: 'add', path: `/\u5F53\u524D\u4E8B\u4EF6/${encodeJsonPointerToken(catalog.key)}`, value: nextState }, scenarioControlPatch(catalog, '\u8FD0\u884C\u4E2D')]);
    if (!saved) return;
    $(`#${SCRIPT_ID}-popup`).remove();
    showToast('success', `Đã kích hoạt: ${entry.name}`);
    refreshStatusBar();
    if (!sendScenarioMessageToChat(buildScenarioStartMessage(kind, entry))) showToast('warning', 'Phụ bản đã kích hoạt, nhưng gửi thất bại: không tìm thấy ô nhập chat của Tavern');
  };

  const unlockScenarioEntry = async (kind, entryName) => {
    const { $ } = getCore();
    const catalog = SCENARIO_CATALOGS[kind];
    const entryIndex = catalog?.entries.findIndex(item => item.name === entryName) ?? -1;
    const entry = entryIndex >= 0 ? catalog.entries[entryIndex] : null;
    const data = fetchLatestMvuData();
    if (!catalog || !entry || !getScenarioLedgerKinds(data).includes(kind)) return;
    const status = readScenarioCatalogState(data, catalog);
    if (status.running.length > 0) { showToast('warning', `${catalog.title} đã có hạng mục đang tiến hành: ${formatScenarioNameList(status.running)}`); return; }
    const prerequisites = catalog.entries.slice(0, entryIndex).filter(item => !status.completedSet.has(item.name));
    if (!prerequisites.length) { showToast('info', `「${entry.name}」không còn tiền trí chưa hoàn thành`); refreshStatusBar(); return; }
    const updates = {};
    prerequisites.forEach(item => { updates[item.name] = '\u5DF2\u5B8C\u6210'; });
    const nextState = applyScenarioStateUpdates(status.state, updates);
    const saved = await applyMvuPatches([{ op: 'add', path: `/\u5F53\u524D\u4E8B\u4EF6/${encodeJsonPointerToken(catalog.key)}`, value: nextState }, scenarioControlPatch(catalog, '\u5F85\u5F00\u542F')]);
    if (!saved) return;
    showToast('success', `Đã mở khóa sớm: ${entry.name}`);
    refreshStatusBar();
    const wasOpen = $(`#${SCRIPT_ID}-popup`).length > 0;
    if (wasOpen) {
      showScenarioLedgerPopup(fetchLatestMvuData());
      const $popup = $(`#${SCRIPT_ID}-popup`);
      $popup.find(`.scenario-tab[data-tab="${kind}"]`).trigger('click');
      $popup.find(`.scenario-entry[data-kind="${kind}"][data-name="${encodeURIComponent(entryName)}"]`).addClass('expanded');
    }
  };

  const restartScenarioEntry = async (kind, entryName) => {
    const { $ } = getCore();
    const catalog = SCENARIO_CATALOGS[kind];
    const entryIndex = catalog?.entries.findIndex(item => item.name === entryName) ?? -1;
    const entry = entryIndex >= 0 ? catalog.entries[entryIndex] : null;
    const data = fetchLatestMvuData();
    if (!catalog || !entry || !getScenarioLedgerKinds(data).includes(kind)) return;

    const status = readScenarioCatalogState(data, catalog);
    if (!status.completedSet.has(entry.name)) {
      showToast('warning', `Tiến độ của「${entry.name}」đã thay đổi, vui lòng chọn lại`);
      return;
    }
    const earlierRunning = catalog.entries.slice(0, entryIndex).filter(item => status.runningSet.has(item.name));
    if (earlierRunning.length) {
      showToast('warning', `Phát hiện hạng mục đang tiến hành sớm hơn: ${earlierRunning.map(item => item.name).join(', ')}`);
      return;
    }

    const removeNorms = new Set(catalog.entries.slice(entryIndex).map(item => normalizeScenarioKey(item.name)));
    const resetState = {};
    Object.entries(status.state).forEach(([key, value]) => {
      if (!removeNorms.has(normalizeScenarioKey(key))) resetState[key] = value;
    });
    resetState[entry.name] = '\u8FDB\u884C\u4E2D';
    const patches = [{ op: 'add', path: `/\u5F53\u524D\u4E8B\u4EF6/${encodeJsonPointerToken(catalog.key)}`, value: resetState }, scenarioControlPatch(catalog, '\u8FD0\u884C\u4E2D')];

    if (kind === 'fright') {
      const rawRatings = data?.\u5F53\u524D\u4E8B\u4EF6?.\u60CA\u609A\u4E50\u56ED\u526F\u672C\u8BC4\u4EF7;
      if (rawRatings && typeof rawRatings === 'object' && !Array.isArray(rawRatings)) {
        const removeRatingNorms = new Set(catalog.entries.slice(entryIndex).map(item => normalizeScenarioKey(item.name)));
        const resetRatings = {};
        Object.entries(rawRatings).forEach(([key, value]) => {
          if (!removeRatingNorms.has(normalizeScenarioKey(key))) resetRatings[key] = value;
        });
        patches.push({ op: 'add', path: '/\u5F53\u524D\u4E8B\u4EF6/\u60CA\u609A\u4E50\u56ED\u526F\u672C\u8BC4\u4EF7', value: resetRatings });
      }
    }

    const saved = await applyMvuPatches(patches);
    if (!saved) return;
    $(`#${SCRIPT_ID}-popup`).remove();
    showToast('success', `Đã đặt lại tiến độ phụ bản về: ${entry.name}`);
    refreshStatusBar();
    if (!sendScenarioMessageToChat(buildScenarioStartMessage(kind, entry))) showToast('warning', 'Phụ bản đã kích hoạt, nhưng gửi thất bại: không tìm thấy ô nhập chat của Tavern');
  };

  const showScenarioLedgerPopup = (data) => {
    const { $ } = getCore();
    const kinds = getScenarioLedgerKinds(data);
    if (!kinds.length) return;
    $(`#${SCRIPT_ID}-popup`).remove();
    const states = Object.fromEntries(kinds.map(kind => [kind, readScenarioCatalogState(data, SCENARIO_CATALOGS[kind])]));
    const total = kinds.reduce((sum, kind) => sum + SCENARIO_CATALOGS[kind].entries.length, 0);
    const completedTotal = kinds.reduce((sum, kind) => sum + states[kind].completed.length, 0);
    const runningTotal = kinds.reduce((sum, kind) => sum + states[kind].running.length, 0);
    const pausedTotal = kinds.reduce((sum, kind) => sum + (states[kind].paused ? states[kind].running.length : 0), 0);
    const initialTab = kinds.find(kind => states[kind].running.length > 0) || kinds[0];

    const renderEntry = (kind, entry) => {
      const state = states[kind];
      const catalog = SCENARIO_CATALOGS[kind];
      const entryIndex = catalog.entries.findIndex(item => item.name === entry.name);
      const running = state.runningSet.has(entry.name), completed = state.completedSet.has(entry.name);
      const hasRunning = state.running.length > 0;
      const prereqAllComplete = catalog.entries.slice(0, entryIndex).every(item => state.completedSet.has(item.name));
      const available = !running && !completed && !hasRunning && prereqAllComplete;
      const canUnlockEarly = !running && !completed && !hasRunning && !prereqAllComplete;
      const rating = kind === 'fright' && completed ? readFrightScenarioRating(data, entry.name) : null;
      const statusClass = running ? (state.paused ? 'paused' : 'running') : (completed ? 'completed' : (available ? 'available' : (canUnlockEarly ? 'locked unlockable' : 'locked')));
      const statusText = running ? (state.paused ? 'Đã tạm dừng' : 'Đang tiến hành') : (completed ? 'Đã hoàn thành' : (available ? 'Chờ thực hiện' : (canUnlockEarly ? 'Chưa mở khóa' : (state.paused ? 'Đang có chương tạm dừng' : 'Có phụ bản đang chạy'))));
      const statusIcon = running ? (state.paused ? 'ri-pause-circle-fill' : 'ri-play-circle-fill') : (completed ? 'ri-checkbox-circle-fill' : (available ? 'ri-checkbox-blank-circle-line' : (canUnlockEarly ? 'ri-lock-unlock-line' : 'ri-lock-2-line')));
      const encodedName = encodeURIComponent(entry.name);
      const meta = kind === 'dragon'
        ? `${entry.category} · Địa điểm: ${entry.location} · Tiền trí: ${entry.prerequisite}`
        : (kind === 'amber' && entry.prerequisite && entry.prerequisite !== 'Không'
          ? `${entry.category} · Tiền trí: ${entry.prerequisite}`
          : entry.category);
      const gradeBadge = rating?.grade ? `<span class="scenario-grade grade-${rating.grade.toLowerCase()}" title="Đánh giá phụ bản">${rating.grade}</span>` : '';
      const ratingRows = rating ? [
        rating.result ? `<div><span>Kết quả kết toán</span><b>${escapeScenarioHtml(rating.result)}</b></div>` : '',
        rating.main ? `<div><span>Nhiệm vụ chính tuyến</span><b>${escapeScenarioHtml(rating.main)}</b></div>` : '',
        rating.side ? `<div><span>Nhiệm vụ nhánh</span><b>${escapeScenarioHtml(rating.side)}</b></div>` : '',
        rating.hidden ? `<div><span>Nhiệm vụ ẩn</span><b>${escapeScenarioHtml(rating.hidden)}</b></div>` : ''
      ].filter(Boolean).join('') : '';
      const ratingHtml = kind === 'fright' && completed
        ? (rating
          ? `<section class="scenario-rating-card"><div class="scenario-rating-head"><span><i class="ri-medal-line"></i> Đánh giá phụ bản của tôi</span>${gradeBadge || '<em>Chưa định cấp</em>'}</div>${ratingRows ? `<div class="scenario-rating-grid">${ratingRows}</div>` : ''}${rating.comment ? `<blockquote>${escapeScenarioHtml(rating.comment)}</blockquote>` : ''}</section>`
          : `<section class="scenario-rating-card missing"><i class="ri-information-line"></i><span>Phụ bản đã hoàn thành này chưa có bản ghi đánh giá; có thể đến từ save cũ hoặc kết toán phiên bản cũ.</span></section>`)
        : '';
      return `<article class="scenario-entry ${statusClass}" data-kind="${kind}" data-name="${encodedName}">
        <button class="scenario-entry-main" type="button"><span class="scenario-order">${entry.order}</span><span class="scenario-entry-copy"><strong>${escapeScenarioHtml(entry.name)}</strong><small>${escapeScenarioHtml(meta)}</small></span><span class="scenario-status">${gradeBadge}<i class="${statusIcon}"></i>${statusText}</span><i class="ri-arrow-down-s-line scenario-expand-icon"></i></button>
        <div class="scenario-outline"><div class="scenario-outline-title"><i class="ri-file-list-3-line"></i> ${kind === 'sea' ? 'Bối cảnh chương' : 'Đại cương phụ bản'}</div>${kind === 'sea' && !running && !completed ? '' : `<p>${escapeScenarioHtml(entry.summary)}</p>`}${ratingHtml}${running ? '' : `<button type="button" class="scenario-start-btn${canUnlockEarly ? ' scenario-unlock-btn' : ''}" data-kind="${kind}" data-name="${encodedName}" ${available || completed || canUnlockEarly ? '' : 'disabled'}><i class="${completed ? 'ri-restart-line' : (available ? 'ri-navigation-line' : (canUnlockEarly ? 'ri-lock-unlock-line' : 'ri-lock-2-line'))}"></i> ${completed ? 'Thực hiện lại' : (available ? 'Đi thực hiện' : (canUnlockEarly ? 'Mở khóa sớm' : 'Hãy kết thúc chương hiện tại trước'))}</button>`}</div>
      </article>`;
    };

    const renderPane = (kind) => {
      const catalog = SCENARIO_CATALOGS[kind], state = states[kind], next = state.next;
      const nextButton = state.running.length
        ? `<section class="scenario-current-card${state.paused ? ' is-paused' : ''}">${state.running.map(name => `<div class="scenario-current-item">
            <div class="scenario-current-heading"><span><i class="${state.paused ? 'ri-pause-circle-line' : 'ri-play-circle-line'}"></i> ${kind === 'fright' ? 'Phụ bản' : 'Chương'} hiện tại</span><em>${state.paused ? 'Đã tạm dừng' : 'Đang tiến hành'}</em></div>
            <strong class="scenario-current-name">${escapeScenarioHtml(translateStatusBarRuntimeText(name))}</strong>
            <div class="scenario-current-actions"><button type="button" class="scenario-chapter-action scenario-toggle-action" data-kind="${kind}" data-name="${encodeURIComponent(name)}" data-action="${state.paused ? 'resume' : 'pause'}"><i class="${state.paused ? 'ri-play-fill' : 'ri-pause-fill'}"></i>${state.paused ? 'Tiếp tục' : 'Tạm dừng'}</button><button type="button" class="scenario-chapter-action scenario-end-action" data-kind="${kind}" data-name="${encodeURIComponent(name)}" data-action="end"><i class="ri-stop-circle-line"></i>Kết thúc ${kind === 'fright' ? 'phụ bản' : 'chương'}</button></div>
          </div>`).join('')}</section>`
        : (next ? `<button class="scenario-next-btn scenario-start-btn" type="button" data-kind="${kind}" data-name="${encodeURIComponent(next.name)}"><span class="scenario-next-copy"><small>${kind === 'fright' ? 'Phụ bản tiếp theo' : 'Chương tiếp theo'}</small><b>${escapeScenarioHtml(next.name)}</b></span><i class="ri-arrow-right-line"></i></button>`
          : `<div class="scenario-current-strip completed-all"><i class="ri-trophy-line"></i><span>${catalog.title} đã hoàn tất toàn bộ danh sách cố định</span></div>`);
      const originalLauncher = kind === 'fright' && !state.running.length ? `<section class="scenario-original-launcher">
        <div class="scenario-original-heading"><span><i class="ri-magic-line"></i> Phụ bản gốc ngẫu nhiên</span><small>Chọn chủ đề hoặc để hệ thống ngẫu nhiên</small></div>
        <div class="scenario-original-controls">
          <select class="scenario-original-theme-select" aria-label="Chủ đề phụ bản gốc" ${state.running.length ? 'disabled' : ''}>
            <option value="${FRIGHT_ORIGINAL_RANDOM_VALUE}">Chủ đề ngẫu nhiên</option>
            ${FRIGHT_ORIGINAL_THEMES.map(theme => `<option value="${escapeScenarioHtml(theme)}">${escapeScenarioHtml(theme)}</option>`).join('')}
          </select>
          <button class="scenario-original-start-btn" type="button" ${state.running.length ? 'disabled' : ''}><i class="ri-rocket-2-line"></i> Xuất phát phụ bản gốc</button>
        </div>
      </section>` : '';
      return `<section class="scenario-pane ${kind === initialTab ? 'active' : ''}" data-pane="${kind}">${originalLauncher}${nextButton}<div class="scenario-list">${catalog.entries.map(entry => renderEntry(kind, entry)).join('')}</div></section>`;
    };

    const popupHtml = `<div id="${SCRIPT_ID}-popup" class="fusion-popup-overlay scenario-ledger-popup${kinds.includes('sea') ? ' sea-ledger-popup' : ''}"><div class="race-chess-card scenario-ledger-card">
      <button class="popup-close scenario-ledger-close" type="button" title="Đóng quyển hành động phụ bản" aria-label="Đóng quyển hành động phụ bản"><i class="ri-close-line" aria-hidden="true"></i></button>
      <header class="scenario-ledger-header"><div class="scenario-ledger-emblem"><i class="${kinds.includes('sea') ? 'ri-compass-3-line' : 'ri-file-list-3-line'}"></i></div><div><div class="scenario-ledger-kicker">${kinds.includes('sea') ? 'DEEP SEA · VOYAGE LOG' : 'SCENARIO ARCHIVE'}</div><h2>Quyển hành động phụ bản</h2><p>Đã hoàn thành ${completedTotal} / ${total}${runningTotal > pausedTotal ? ` · Đang tiến hành ${runningTotal - pausedTotal}` : ''}${pausedTotal ? ` · Tạm dừng ${pausedTotal}` : ''}</p></div></header>
      <nav class="scenario-tabs"${kinds.length < 2 ? ' style="display:none;"' : ''}>${kinds.map(kind => {
        const catalog = SCENARIO_CATALOGS[kind];
        return `<button class="scenario-tab ${kind === initialTab ? 'active' : ''}" data-tab="${kind}"><i class="${catalog.icon}"></i>${catalog.title} <span>${states[kind].completed.length}/${catalog.entries.length}</span></button>`;
      }).join('')}</nav>
      <div class="scenario-ledger-body">${kinds.map(kind => renderPane(kind)).join('')}</div><footer class="scenario-ledger-footer"><i class="ri-information-line"></i> ${kinds.includes('sea') ? 'Các chương được ghi danh theo thứ tự; hướng ra khơi, thám hiểm và diễn biến sự kiện vẫn theo trải nghiệm thực tế.' : 'Phụ bản mở khóa theo thứ tự, chỉ mục đã xong hết tiền trí mới vào ngay được; mục chưa mở khóa có thể bấm "Mở khóa sớm" để tự động hoàn thành tiền trí. Mục đã hoàn thành có thể quay lui và thực hiện lại.'}</footer>
    </div></div>`;
    $(`#${SCRIPT_ID}-panel`).append(popupHtml);
    const $popup = $(`#${SCRIPT_ID}-popup`);
    $popup.on('click', function (event) { if (event.target === this || $(event.target).closest('.popup-close').length) $(this).remove(); });
    $popup.on('click', '.scenario-tab', function (event) { event.stopPropagation(); const tab = $(this).attr('data-tab'); $popup.find('.scenario-tab').removeClass('active'); $(this).addClass('active'); $popup.find('.scenario-pane').removeClass('active'); $popup.find(`.scenario-pane[data-pane="${tab}"]`).addClass('active'); });
    $popup.on('click', '.scenario-entry-main', function (event) { event.stopPropagation(); $(this).closest('.scenario-entry').toggleClass('expanded'); });
    $popup.on('click', '.scenario-chapter-action', function (event) {
      event.preventDefault(); event.stopPropagation(); if (this.disabled) return;
      const kind = $(this).attr('data-kind'), name = decodeURIComponent($(this).attr('data-name') || '');
      const action = $(this).attr('data-action');
      if (action === 'end') {
        showPanelConfirm(`<strong class="scenario-confirm-title">Kết thúc「${escapeScenarioHtml(name)}」?</strong><span class="scenario-confirm-detail"><i class="ri-stop-circle-line"></i><span>Đánh dấu đã hoàn thành, không phát thưởng và không tự động mở chương tiếp theo.</span></span>`, () => setScenarioChapterControl(kind, name, 'end'));
      } else {
        setScenarioChapterControl(kind, name, action);
      }
    });
    $popup.on('click', '.scenario-original-start-btn', function (event) {
      event.preventDefault(); event.stopPropagation(); if (this.disabled) return;
      const rawTheme = String($popup.find('.scenario-original-theme-select').val() || FRIGHT_ORIGINAL_RANDOM_VALUE);
      const theme = rawTheme === FRIGHT_ORIGINAL_RANDOM_VALUE
        ? FRIGHT_ORIGINAL_THEMES[Math.floor(Math.random() * FRIGHT_ORIGINAL_THEMES.length)]
        : rawTheme;
      const actionText = buildFrightOriginalStartMessage(theme);
      showPanelConfirm(`<strong class="scenario-confirm-title">Xác nhận mở phụ bản gốc?</strong><span class="scenario-confirm-detail"><i class="ri-magic-line"></i><span>Chủ đề lần này: <b>${escapeScenarioHtml(theme)}</b><br>Sau khi xác nhận sẽ tự động gửi: <b>${escapeScenarioHtml(actionText)}</b></span></span>`, () => sendFrightOriginalScenario(theme));
    });
    $popup.on('click', '.scenario-start-btn', function (event) {
      event.preventDefault(); event.stopPropagation(); if (this.disabled) return;
      const kind = $(this).attr('data-kind'), name = decodeURIComponent($(this).attr('data-name') || '');
      const catalog = SCENARIO_CATALOGS[kind];
      const entryIndex = catalog?.entries.findIndex(item => item.name === name) ?? -1;
      const entry = entryIndex >= 0 ? catalog.entries[entryIndex] : null;
      if (!entry) return;

      const latestData = fetchLatestMvuData();
      if (!getScenarioLedgerKinds(latestData).includes(kind)) return;
      const latestState = readScenarioCatalogState(latestData, catalog);
      const actionText = buildScenarioStartMessage(kind, entry);
      if ($(this).hasClass('scenario-unlock-btn')) {
        if (latestState.running.length > 0) { showToast('warning', `${catalog.title} đã có hạng mục đang tiến hành: ${formatScenarioNameList(latestState.running)}`); return; }
        const prerequisites = catalog.entries.slice(0, entryIndex).filter(item => !latestState.completedSet.has(item.name));
        if (!prerequisites.length) { showToast('info', `「${name}」đã có thể thực hiện ngay`); refreshStatusBar(); return; }
        showPanelConfirm(`<strong class="scenario-confirm-title">Xác nhận mở khóa sớm「${escapeScenarioHtml(name)}」?</strong><span class="scenario-confirm-detail"><i class="ri-error-warning-line"></i><span>Sẽ đánh dấu <b>${prerequisites.length}</b> mục tiền trí phía trước là "Đã hoàn thành": <b>${prerequisites.map(item => escapeScenarioHtml(item.name)).join(', ')}</b>.<br>Sau khi xác nhận,「<b>${escapeScenarioHtml(name)}</b>」sẽ mở khóa thành "Chờ thực hiện", lúc đó bấm "Đi thực hiện" là khởi hành. Thao tác này không thể hoàn tác.</span></span>`, () => unlockScenarioEntry(kind, name));
        return;
      }
      if (latestState.completedSet.has(name)) {
        const discarded = catalog.entries.slice(entryIndex + 1).filter(item => latestState.runningSet.has(item.name) || latestState.completedSet.has(item.name));
        const discardedText = discarded.length
          ? `Sẽ xóa vĩnh viễn tiến độ các mục phía sau: <b>${discarded.map(item => escapeScenarioHtml(item.name)).join(', ')}</b>.<br>`
          : 'Sau mục này chưa có tiến độ nào được ghi nhận.<br>';
        showPanelConfirm(`<strong class="scenario-confirm-title">Xác nhận thực hiện lại「${escapeScenarioHtml(name)}」?</strong><span class="scenario-confirm-detail"><i class="ri-error-warning-line"></i><span>${discardedText}Sau khi xác nhận,「<b>${escapeScenarioHtml(name)}</b>」sẽ thành mục mới nhất ở trạng thái "Đang tiến hành"${kind === 'fright' ? ', đánh giá cũ của mục này và các mục sau cũng bị xóa' : ''}. Thao tác này không thể hoàn tác.</span></span>`, () => restartScenarioEntry(kind, name));
        return;
      }
      if (latestState.runningSet.has(name)) {
        showToast('info', `「${name}」đã ở trạng thái đang tiến hành`);
        return;
      }
      if (latestState.running.length > 0) {
        showToast('warning', `${catalog.title} đã có hạng mục đang tiến hành: ${formatScenarioNameList(latestState.running)}`);
        return;
      }
      const skipped = catalog.entries.slice(0, entryIndex).filter(item => !latestState.completedSet.has(item.name));
      if (skipped.length) {
        showPanelConfirm(`<strong class="scenario-confirm-title">Xác nhận nhảy cóc thẳng tới「${escapeScenarioHtml(name)}」?</strong><span class="scenario-confirm-detail"><i class="ri-error-warning-line"></i><span>Sẽ tự động đánh dấu hoàn thành <b>${skipped.length}</b> mục trước đó: <b>${skipped.map(item => escapeScenarioHtml(item.name)).join(', ')}</b>.<br>Sau khi xác nhận sẽ khởi hành từ「<b>${escapeScenarioHtml(name)}</b>」và tự động gửi: <b>${escapeScenarioHtml(actionText)}</b></span></span>`, () => activateScenarioEntry(kind, name));
        return;
      }
      showPanelConfirm(`<strong class="scenario-confirm-title">Xác nhận kích hoạt「${escapeScenarioHtml(name)}」?</strong><span class="scenario-confirm-detail"><i class="ri-information-line"></i><span>Sau khi xác nhận sẽ ghi "Đang tiến hành" và tự động gửi: <b>${escapeScenarioHtml(actionText)}</b></span></span>`, () => activateScenarioEntry(kind, name));
    });
  };
  // ==================== \u526F\u672C\u5377\u8F74\u7ED3\u675F ====================

  // \u6784\u5EFA\u6B66\u5668\u5185\u5BB9 (Fusion\u98CE\u683C) - \u6309\u8981\u6C42\u5C55\u793A\u4F24\u5BB3\u9AB0\u548C\u57FA\u7840\u9762\u677F
  const buildFusionWeaponContent = (data, options = {}) => {
    const level = data.\u7B49\u7EA7 || 1;
    const grade = data.\u54C1\u7EA7 || 0;
    const damageDice = data.\u4F24\u5BB3\u9AB0 || '1d6';
    const levelCoef = data.\u7B49\u7EA7\u7CFB\u6570 || 1;
    const weaponFixedDmg = data.\u56FA\u5B9A\u4F24\u5BB3 || 0;
    const bonus = data.\u5C5E\u6027\u52A0\u6210 || {};
    const effect = data.\u6548\u679C || '';
    const desc = data.\u63CF\u8FF0 || '';

    const gradeDisplay = getGradeDisplay(grade);
    const showLevel = options.showLevel !== false;
    // \u57FA\u7840\u9762\u677F\u4EC5\u5C55\u793A\u6B66\u5668\u539F\u59CB\u503C，\u4E0D\u53E0\u52A0\u89D2\u8272\u5C5E\u6027\u8C03\u6574\u503C
    const damageRange = calculateDamageRange(damageDice, levelCoef, weaponFixedDmg);

    // \u6784\u5EFA\u5C5E\u6027\u52A0\u6210\u663E\u793A
    const bonusEntries = Object.entries(bonus).filter(([, v]) => v !== 0);
    const bonusHtml = bonusEntries.length > 0
      ? bonusEntries.map(([k, v]) => `<span class="f-bonus-tag">${translateStatusBarRuntimeText(k)} <em>${v > 0 ? '+' : ''}${v}</em></span>`).join('')
      : '';
    const tagSection = renderFusionTagsSection(data.\u6807\u7B7E);

    return `
      <div class="f-stat-bar">
        ${showLevel ? `
        <div class="f-mini-stat">
          <span class="f-ms-label">Cấp</span>
          <span class="f-ms-val">${level}</span>
        </div>
        ` : ''}
        <div class="f-mini-stat">
          <span class="f-ms-label">Cấp phẩm</span>
          <span class="f-ms-val ${gradeDisplay.className}">${translateStatusBarRuntimeText(gradeDisplay.text)}</span>
        </div>
      </div>
      <div class="f-content">
        <div class="f-data-group">
          <div class="f-data-row">
            <span class="f-data-label"><i class="ri-sword-line"></i> Xúc xắc sát thương</span>
            <span class="f-data-val val-dice">${damageDice}</span>
          </div>
          <div class="f-data-row">
            <span class="f-data-label"><i class="ri-scales-line"></i> Chỉ số nền</span>
            <span class="f-data-val">${damageRange}</span>
          </div>
        </div>
        ${tagSection}
        ${bonusHtml ? `
          <div class="f-section-title"><i class="ri-add-circle-line"></i> Cộng thuộc tính</div>
          <div class="f-bonus-box">${bonusHtml}</div>
        ` : ''}
        ${effect ? `
          <div class="f-section-title"><i class="ri-flashlight-line"></i> Hiệu ứng</div>
          ${renderFusionEffectContent(translateStatusBarRuntimeText(effect))}
        ` : ''}
        ${desc ? `<div class="f-flavor">"${translateStatusBarRuntimeText(desc)}"</div>` : ''}
      </div>
    `;
  };

  // \u6784\u5EFA\u9632\u5177/\u9996\u9970\u5185\u5BB9 (Fusion\u98CE\u683C)
  const buildFusionArmorContent = (data, type) => {
    const level = data.\u7B49\u7EA7 || 1;
    const grade = data.\u54C1\u7EA7 || 0;
    const defense = data.\u9632\u5FA1\u529B || data.\u9632\u5FA1 || 0;
    const bonus = data.\u5C5E\u6027\u52A0\u6210 || {};
    const effect = data.\u6548\u679C || 'Không';
    const desc = data.\u63CF\u8FF0 || '';

    const gradeDisplay = getGradeDisplay(grade);
    const defenseLabel = type === 'accessory' ? 'Phòng ngự ma pháp' : 'Phòng ngự vật lý';
    const defenseIcon = type === 'accessory' ? 'ri-magic-line' : 'ri-shield-line';

    // \u6784\u5EFA\u5C5E\u6027\u52A0\u6210\u663E\u793A
    const bonusEntries = Object.entries(bonus).filter(([, v]) => v !== 0);
    const bonusHtml = bonusEntries.length > 0
      ? bonusEntries.map(([k, v]) => `<span class="f-bonus-tag">${translateStatusBarRuntimeText(k)} <em>${v > 0 ? '+' : ''}${v}</em></span>`).join('')
      : '';
    const tagSection = renderFusionTagsSection(data.\u6807\u7B7E);

    return `
      <div class="f-stat-bar">
        <div class="f-mini-stat">
          <span class="f-ms-label">Cấp</span>
          <span class="f-ms-val">${level}</span>
        </div>
        <div class="f-mini-stat">
          <span class="f-ms-label">Cấp phẩm</span>
          <span class="f-ms-val ${gradeDisplay.className}">${translateStatusBarRuntimeText(gradeDisplay.text)}</span>
        </div>
      </div>
      <div class="f-content">
        <div class="f-data-group">
          <div class="f-data-row">
            <span class="f-data-label"><i class="${defenseIcon}"></i> ${defenseLabel}</span>
            <span class="f-data-val">${defense}</span>
          </div>
        </div>
        ${tagSection}
        ${bonusHtml ? `
          <div class="f-section-title"><i class="ri-add-circle-line"></i> Cộng thuộc tính</div>
          <div class="f-bonus-box">${bonusHtml}</div>
        ` : ''}
        ${effect && effect !== '\u65E0' && effect !== 'Không' ? `
          <div class="f-section-title"><i class="ri-flashlight-line"></i> Hiệu ứng</div>
          ${renderFusionEffectContent(translateStatusBarRuntimeText(effect))}
        ` : ''}
        ${desc ? `<div class="f-flavor">"${translateStatusBarRuntimeText(desc)}"</div>` : ''}
      </div>
    `;
  };

  const SPECIAL_EQUIP_SLOT = '\u7279\u6B8A\u88C5\u5907';
  const STANDARD_EQUIP_SLOTS = new Set(['\u4E3B\u624B', '\u526F\u624B', '\u62A4\u80A9', '\u4E0A\u8863', '\u8170\u5E26', '\u4E0B\u88C5', '\u978B\u5B50', '\u9879\u94FE', '\u624B\u956F', '\u6212\u6307']);
  const TITAN_GRIP_TRAIT_NAMES = new Set(['Nắm giữ Titan', 'Cú nắm Titan', 'Nắm Giữ Titan', 'Cầm Nắm Titan', '\u6CF0\u5766\u4E4B\u63E1']);
  const DUAL_ARMAMENT_TRAIT_NAMES = new Set(['Song Cực Vũ Trang', 'Song cực vũ trang', 'Vũ trang song cực', '\u53CC\u6781\u6B66\u88C5']);

  const getEquipStoredSlot = (equipData) => String(equipData?.\u90E8\u4F4D || '').trim();
  const getEquipOriginSlot = (equipData) => String(equipData?.\u539F\u59CB\u90E8\u4F4D || equipData?.\u90E8\u4F4D || '').trim();
  const getEquipType = (equipData) => String(equipData?.\u7C7B\u578B || '').trim();
  const isEquipStored = (equipData) => {
    if (!equipData || typeof equipData !== 'object') return true;
    const value = equipData.\u88C5\u5907\u7BB1;
    if (value === undefined || value === null || value === '') return true;
    if (value === true || value === 1 || value === '1') return true;
    if (typeof value === 'string') {
      const normalized = value.trim().toLowerCase();
      return normalized === 'true' || normalized === 'yes' || normalized === '\u662F' || normalized === 'có';
    }
    return Boolean(value);
  };
  const isEquipEquipped = (equipData) => !isEquipStored(equipData);
  const isShieldLikeEquip = (equipData) => {
    const equipType = getEquipType(equipData);
    const storedSlot = getEquipStoredSlot(equipData);
    const originSlot = getEquipOriginSlot(equipData);
    return equipType === '\u76FE\u724C' || storedSlot === '\u76FE\u724C' || originSlot === '\u76FE\u724C';
  };
  const getTraitNameSet = (\u4EBA\u7269) => new Set(Object.keys(\u4EBA\u7269?.\u7279\u8D28 || {}).map(name => String(name || '').trim()));
  const getOffhandRuleState = (\u4EBA\u7269) => {
    const traitSet = getTraitNameSet(\u4EBA\u7269);
    const lowerTraits = new Set([...traitSet].map(n => n.toLowerCase()));
    const hasAny = (names) => [...names].some(name => traitSet.has(name) || lowerTraits.has(name.toLowerCase()));
    const hasTitanGrip = String(\u4EBA\u7269?.\u79CD\u65CF || '').trim() === '\u5DE8\u4EBA\u79CD' || hasAny(TITAN_GRIP_TRAIT_NAMES);
    const hasDualArmament = hasAny(DUAL_ARMAMENT_TRAIT_NAMES);
    return {
      hasTitanGrip,
      hasDualArmament,
      canUseOffhandWeapon: hasTitanGrip || hasDualArmament,
      canUseOffhandShield: hasDualArmament,
      hasSynergy: hasTitanGrip && hasDualArmament
    };
  };
  const isStandardEquipSlot = (slotName) => STANDARD_EQUIP_SLOTS.has(String(slotName || '').trim());
  const isSpecialEquipSlot = (slotName) => String(slotName || '').trim() === SPECIAL_EQUIP_SLOT;
  const shouldUseSpecialEquipSlot = (equipData) => {
    const storedSlot = getEquipStoredSlot(equipData);
    if (isStandardEquipSlot(storedSlot)) return false;
    const originSlot = getEquipOriginSlot(equipData);
    return !!originSlot && !isStandardEquipSlot(originSlot);
  };
  const resolveEquipTargetSlot = (equipData) => shouldUseSpecialEquipSlot(equipData) ? SPECIAL_EQUIP_SLOT : getEquipStoredSlot(equipData);
  const isSpecialEquippedItem = (equipData) => !!equipData && isEquipEquipped(equipData) && resolveEquipTargetSlot(equipData) === SPECIAL_EQUIP_SLOT;
  const findEquippedEntryBySlot = (\u88C5\u5907\u5217\u8868, slotName) => {
    const normalizedSlot = String(slotName || '').trim();
    return Object.entries(\u88C5\u5907\u5217\u8868 || {}).find(([, item]) => {
      if (!item || !isEquipEquipped(item)) return false;
      if (isSpecialEquipSlot(normalizedSlot)) return isSpecialEquippedItem(item);
      return getEquipStoredSlot(item) === normalizedSlot;
    }) || null;
  };
  const findEquippedItemBySlot = (\u88C5\u5907\u5217\u8868, slotName) => findEquippedEntryBySlot(\u88C5\u5907\u5217\u8868, slotName)?.[1] || null;
  const findEquippedSpecialEntry = (\u88C5\u5907\u5217\u8868) => findEquippedEntryBySlot(\u88C5\u5907\u5217\u8868, SPECIAL_EQUIP_SLOT);
  const findEquippedSpecialItem = (\u88C5\u5907\u5217\u8868) => findEquippedSpecialEntry(\u88C5\u5907\u5217\u8868)?.[1] || null;
  const getEquippedPopupMeta = (equipData) => {
    if (!equipData) return null;
    const resolvedSlot = resolveEquipTargetSlot(equipData);
    if (isSpecialEquipSlot(resolvedSlot)) {
      return { type: 'special', slotName: SPECIAL_EQUIP_SLOT };
    }
    const storedSlot = getEquipStoredSlot(equipData);
    if (equipData.\u7C7B\u578B === '\u6B66\u5668') {
      return {
        type: storedSlot === '\u526F\u624B' ? 'offhand' : 'weapon',
        slotName: storedSlot || '\u4E3B\u624B'
      };
    }
    if (equipData.\u7C7B\u578B === '\u9632\u5177') {
      return { type: 'armor', slotName: storedSlot || '\u9632\u5177' };
    }
    if (isShieldLikeEquip(equipData)) {
      return { type: 'armor', slotName: storedSlot || '\u76FE\u724C' };
    }
    if (equipData.\u7C7B\u578B === '\u9996\u9970') {
      return { type: 'accessory', slotName: storedSlot || '\u9996\u9970' };
    }
    return null;
  };

  const buildFusionSpecialContent = (data) => {
    const level = data.\u7B49\u7EA7 || 1;
    const grade = data.\u54C1\u7EA7 || 0;
    const type = data.\u7C7B\u578B || '\u7279\u6B8A';
    const bonus = data.\u5C5E\u6027\u52A0\u6210 || {};
    const effect = data.\u6548\u679C || '\u65E0';
    const desc = data.\u63CF\u8FF0 || '';

    const gradeDisplay = getGradeDisplay(grade);
    const bonusEntries = Object.entries(bonus).filter(([, v]) => v !== 0);
    const bonusHtml = bonusEntries.length > 0
      ? bonusEntries.map(([k, v]) => `<span class="f-bonus-tag">${escapeFusionText(translateStatusBarRuntimeText(k))} <em>${v > 0 ? '+' : ''}${v}</em></span>`).join('')
      : '';
    const tagSection = renderFusionTagsSection(data.\u6807\u7B7E);

    return `
      <div class="f-stat-bar">
        <div class="f-mini-stat">
          <span class="f-ms-label">Cấp độ</span>
          <span class="f-ms-val">${level}</span>
        </div>
        <div class="f-mini-stat">
          <span class="f-ms-label">Cấp phẩm</span>
          <span class="f-ms-val ${gradeDisplay.className}">${gradeDisplay.text}</span>
        </div>
      </div>
      <div class="f-content">
        <div class="f-data-group">
          <div class="f-data-row">
            <span class="f-data-label"><i class="ri-layout-grid-line"></i> Loại trang bị</span>
            <span class="f-data-val">${escapeFusionText(translateStatusBarRuntimeText(type))}</span>
          </div>
        </div>
        ${tagSection}
        ${bonusHtml ? `
          <div class="f-section-title"><i class="ri-add-circle-line"></i> Cộng thuộc tính</div>
          <div class="f-bonus-box">${bonusHtml}</div>
        ` : ''}
        <div class="f-section-title"><i class="ri-flashlight-line"></i> Hiệu ứng</div>
        ${renderFusionEffectContent(translateStatusBarRuntimeText(effect))}
        ${desc ? `<div class="f-flavor">"${formatFusionText(translateStatusBarRuntimeText(desc))}"</div>` : ''}
      </div>
    `;
  };

  // \u6784\u5EFA\u7269\u54C1\u5185\u5BB9 (Fusion\u98CE\u683C)
  const buildFusionItemContent = (data) => {
    const count = data.\u6570\u91CF || 1;
    const itemType = data.\u7C7B\u578B || '\u6D88\u8017\u54C1';
    const effect = data.\u6548\u679C || '\u65E0';
    const desc = data.\u63CF\u8FF0 || '';
    const tagSection = renderFusionTagsSection(data.\u6807\u7B7E);

    // \u7C7B\u578B\u56FE\u6807\u6620\u5C04
    const typeIcons = {
      '\u6D88\u8017\u54C1': 'ri-flask-line',
      '\u6750\u6599': 'ri-tools-line',
      '\u4EFB\u52A1\u9053\u5177': 'ri-bookmark-line'
    };
    const typeIcon = typeIcons[itemType] || 'ri-box-3-line';

    return `
      <div class="f-stat-bar">
        <div class="f-mini-stat">
          <span class="f-ms-label">Loại</span>
          <span class="f-ms-val">${translateStatusBarRuntimeText(itemType)}</span>
        </div>
        <div class="f-mini-stat">
          <span class="f-ms-label">Số lượng</span>
          <span class="f-ms-val">${count}</span>
        </div>
      </div>
      <div class="f-content">
        ${tagSection}
        <div class="f-section-title"><i class="${typeIcon}"></i> Hiệu ứng</div>
        ${renderFusionEffectContent(translateStatusBarRuntimeText(effect))}
        ${desc ? `<div class="f-flavor">"${desc}"</div>` : ''}
      </div>
    `;
  };

  // \u6784\u5EFA\u6280\u80FD\u5185\u5BB9 (Fusion\u98CE\u683C)
  const buildFusionSkillContent = (data, skillName) => {
    const comboSlotMetaRaw = data.__comboSlotMetaRaw || '';
    const isComboSlotPopup = !!comboSlotMetaRaw;
    const baseLevel = data.\u5F53\u524D\u7B49\u7EA7 || data.\u6280\u80FD\u7B49\u7EA7 || 0;
    const tier = normalizeSkillTierKey(data.\u9636\u4F4D) || '\u57FA\u7840';
    const tierConfig = TIER_CONFIG[tier] || {};
    const maxLevel = tierConfig.\u7B49\u7EA7\u4E0A\u9650 || data.\u7B49\u7EA7\u4E0A\u9650 || 1;
    const type = data.\u7C7B\u578B || '\u4E3B\u52A8';
    const cd = tierConfig.\u51B7\u5374 || data.\u51B7\u5374 || 0;
    const spCost = tierConfig.SP\u6D88\u8017 || 0;
    const requiredLevel = tierConfig.\u4E60\u5F97\u7B49\u7EA7 || 1;
    const desc = data.\u63CF\u8FF0 || '';

    // \u8BA1\u7B97\u88C5\u5907\u6280\u80FD\u7B49\u7EA7\u52A0\u6210（\u89C9\u9192\u6280\u80FD\u4E0A\u96503）
    const latestForBonus = fetchLatestMvuData();
    const \u88C5\u5907\u5217\u8868ForBonus = latestForBonus?.\u4EBA\u7269?.\u88C5\u5907\u5217\u8868 || {};
    const equipBonusesForSkill = collectAllEquipBonuses(\u88C5\u5907\u5217\u8868ForBonus);
    const tierBonus = equipBonusesForSkill[tier] || 0;
    const isAwakeningTier = tier.includes('\u89C9\u9192');
    const rawLevel = baseLevel + (baseLevel > 0 ? tierBonus : 0);
    const level = isAwakeningTier ? Math.min(rawLevel, 3) : rawLevel;

    // \u8BFB\u53D6\u5DF2\u5B58\u50A8\u7684\u4F24\u5BB3\u500D\u7387，\u82E5\u65E0\u5219\u7528\u57FA\u7840\u503C\u9884\u89C8（\u4E0D\u505A\u968F\u673A\u6D6E\u52A8）
    let dmg = data.\u4F24\u5BB3\u500D\u7387;
    if (!dmg) {
      if (level > 0 && data.\u7C7B\u578B !== '\u7279\u6B8A' && data.\u7C7B\u578B !== '\u804C\u4E1A\u7279\u6B8A') {
        const raw = getSkillBaseDamage({ ...data, \u5F53\u524D\u7B49\u7EA7: level }, latestForBonus);
        dmg = Math.round(raw / 10) * 10;
      } else {
        dmg = 0;
      }
    }

    // \u83B7\u53D6\u5F53\u524D\u7B49\u7EA7\u7684\u7279\u6B8A\u6548\u679C（\u6309\u663E\u793A\u7B49\u7EA7\u5339\u914D，\u652F\u6301\u5411\u4E0B\u5339\u914D\u6700\u8FD1\u7B49\u7EA7）
    const special = getSpecialEffect({ ...data, \u5F53\u524D\u7B49\u7EA7: level, \u6280\u80FD\u7B49\u7EA7: level });

    // \u9636\u4F4D\u989C\u8272
    const tierColors = {
      '\u57FA\u7840': '#95a5a6',
      '\u8F6C\u804C': '#3498db',
      '\u8FDB\u9636': '#9b59b6',
      '\u5FC5\u6740': '#e67e22',
      '\u5965\u4E49': '#e74c3c',
      '\u89C9\u9192\u4E00': '#f1c40f',
      '\u89C9\u9192\u4E8C': '#e84393',
      '\u89C9\u9192\u4E09': '#2c3e50'
    };
    const tierColor = tierColors[tier] || '#95a5a6';

    // \u83B7\u53D6\u5F53\u524D\u89D2\u8272\u7B49\u7EA7
    const currentData = fetchLatestMvuData();
    const charLevel = currentData?.\u4EBA\u7269?.\u7B49\u7EA7 || 1;
    const skillTreeData = currentData?.\u4EBA\u7269?.\u6280\u80FD\u6811;
    const availableSP = (skillTreeData?.\u603BSP || 0) - (skillTreeData?.\u5DF2\u4F7F\u7528SP || 0);
    const isUnlocked = charLevel >= requiredLevel;
    const isLearned = baseLevel > 0;

    // \u8BA1\u7B97\u5F53\u524D\u89D2\u8272\u7B49\u7EA7\u9650\u5236\u7684\u6700\u5927\u6280\u80FD\u7B49\u7EA7（\u9012\u589E\u95E8\u69DB）
    const currentMaxLevel = getSkillMaxLevelByCharLevel(data, charLevel);
    const isLevelCapped = baseLevel >= currentMaxLevel && currentMaxLevel < maxLevel;
    const nextRequiredLevel = isLevelCapped ? getNextRequiredCharLevelForSkill(data, baseLevel) : null;

    // \u4ECE\u6280\u80FD\u69FD\u5B9E\u9645\u6570\u636E\u5224\u65AD\u662F\u5426\u88C5\u5907（\u6BD4 \u662F\u5426\u88C5\u5907 \u6807\u5FD7\u66F4\u53EF\u9760）
    const isEquipped = !!(currentData?.\u4EBA\u7269?.\u4E3B\u52A8\u6280\u80FD\u69FD?.[skillName] || currentData?.\u4EBA\u7269?.\u89C9\u9192\u6280\u80FD\u69FD?.[skillName]);
    const isSpecialType = type === '\u804C\u4E1A\u7279\u6B8A';

    // \u7B49\u7EA7\u63A7\u5236\u5668HTML
    let levelControlHtml = '';
    if (!isUnlocked) {
      levelControlHtml = `
        <div class="skill-level-control locked">
          <i class="ri-lock-line"></i>
          <span>Cần nhân vật đạt cấp ${requiredLevel}</span>
        </div>
      `;
    } else if (isSpecialType) {
      // \u804C\u4E1A\u7279\u6B8A\u6280\u80FD：\u53EA\u6709\u4E60\u5F97\u6309\u94AE，\u6CA1\u6709\u7B49\u7EA7\u63A7\u5236
      if (!isLearned) {
        levelControlHtml = `
          <div class="skill-level-control special">
            <button class="skill-learn-special" data-skill="${skillName}">Học kỹ năng</button>
          </div>
        `;
      } else {
        levelControlHtml = `
          <div class="skill-level-control special learned">
            <i class="ri-check-line"></i>
            <span>Đã học</span>
          </div>
        `;
      }
    } else {
      // \u666E\u901A\u6280\u80FD：\u52A0\u51CF\u63A7\u5236\u5668
      const canDecrease = baseLevel > 1;
      const canIncrease = baseLevel < currentMaxLevel && availableSP >= spCost;
      const canReset = baseLevel > 1;
      const canMax = baseLevel < currentMaxLevel && availableSP >= spCost;

      // \u7B49\u7EA7\u9650\u5236\u63D0\u793A
      const levelCapHint = isLevelCapped
        ? `<div class="level-cap-hint"><i class="ri-error-warning-line"></i> Cần nhân vật đạt cấp ${nextRequiredLevel || '?'} mới có thể nâng tiếp</div>`
        : '';

      // \u7B49\u7EA7\u663E\u793A：\u6709\u88C5\u5907\u52A0\u6210\u65F6\u989D\u5916\u6807\u6CE8
      const levelDisplayText = tierBonus > 0 && isLearned
        ? `${baseLevel}<span style="color:#2ecc71;font-size:0.85em"> +${tierBonus}</span> / ${maxLevel}`
        : `${level} / ${maxLevel}`;

      levelControlHtml = `
        <div class="skill-level-control">
          <div class="level-display">
            <span class="level-label">Cấp kỹ năng</span>
            <span class="level-value" data-skill="${skillName}">${levelDisplayText}</span>
          </div>
          <div class="level-buttons">
            <button class="level-btn level-min ${!canReset ? 'disabled' : ''}" data-skill="${skillName}" data-action="min" ${!canReset ? 'disabled' : ''} title="Đặt lại về cấp 1">
              <i class="ri-skip-back-mini-line"></i>
            </button>
            <button class="level-btn level-down ${!canDecrease ? 'disabled' : ''}" data-skill="${skillName}" data-action="down" ${!canDecrease ? 'disabled' : ''} title="Giảm 1 cấp">
              <i class="ri-subtract-line"></i>
            </button>
            <button class="level-btn level-up ${!canIncrease ? 'disabled' : ''}" data-skill="${skillName}" data-action="up" ${!canIncrease ? 'disabled' : ''} title="Tăng 1 cấp (${spCost} SP)">
              <i class="ri-add-line"></i>
            </button>
            <button class="level-btn level-max ${!canMax ? 'disabled' : ''}" data-skill="${skillName}" data-action="max" ${!canMax ? 'disabled' : ''} title="Tăng tới giới hạn hiện tại">
              <i class="ri-skip-forward-mini-line"></i>
            </button>
          </div>
        </div>
        ${levelCapHint}
      `;
    }

    // \u88C5\u5907\u6309\u94AEHTML
    let equipBtnHtml = '';
    if (isLearned && !isSpecialType && (getSkillSystemMode(currentData) !== 'combo' || isComboSlotPopup)) {
      if (isComboSlotPopup) {
        equipBtnHtml = `
          <button class="skill-equip-btn equip" data-skill="${skillName}" data-slot-meta="${comboSlotMetaRaw}"><i class="ri-refresh-line"></i> Đổi kỹ năng</button>
          <button class="skill-equip-btn unequip" data-skill="${skillName}" data-slot-meta="${comboSlotMetaRaw}"><i class="ri-logout-box-line"></i> Tháo kỹ năng</button>
        `;
      } else
        if (isEquipped) {
          equipBtnHtml = `<button class="skill-equip-btn unequip" data-skill="${skillName}"><i class="ri-logout-box-line"></i> Tháo kỹ năng</button>`;
        } else {
          equipBtnHtml = `<button class="skill-equip-btn equip" data-skill="${skillName}"><i class="ri-login-box-line"></i> Trang bị kỹ năng</button>`;
        }
    }

    return `
      <div class="f-stat-bar">
        <div class="f-mini-stat">
          <span class="f-ms-label">Cấp độ</span>
          <span class="f-ms-val">${level} <span style="font-size:0.8em;opacity:0.6">/ ${maxLevel}</span></span>
        </div>
        <div class="f-mini-stat">
          <span class="f-ms-label">Cấp bậc</span>
          <span class="f-ms-val" style="color:${tierColor}">${translateStatusBarRuntimeText(tier)}</span>
        </div>
        <div class="f-mini-stat">
          <span class="f-ms-label">Mở khóa</span>
          <span class="f-ms-val" style="color:${isUnlocked ? '#27ae60' : '#e74c3c'}">${isUnlocked ? '✓' : `Lv.${requiredLevel}`}</span>
        </div>
      </div>
      <div class="f-content">
        <div class="f-data-group">
          ${!isSpecialType && spCost > 0 ? `
          <div class="f-data-row">
            <span class="f-data-label"><i class="ri-star-line"></i> Tiêu hao SP/cấp</span>
            <span class="f-data-val">${spCost}</span>
          </div>` : ''}
          ${cd > 0 ? `
          <div class="f-data-row">
            <span class="f-data-label"><i class="ri-timer-line"></i> Hồi chiêu</span>
            <span class="f-data-val">${cd} lượt</span>
          </div>` : ''}
          ${dmg > 0 ? `
          <div class="f-data-row">
            <span class="f-data-label"><i class="ri-sword-line"></i> Bội suất sát thương</span>
            <span class="f-data-val val-positive">${dmg}%</span>
          </div>` : ''}
        </div>
        <div class="f-section-title"><i class="ri-file-text-line"></i> Mô tả</div>
        <div class="f-effect-box">${translateStatusBarRuntimeText(desc)}</div>
        ${special ? `
          <div class="f-section-title"><i class="ri-magic-line"></i> Hiệu ứng hiện tại (Lv.${level})</div>
          <div class="f-effect-box">${translateStatusBarRuntimeText(special)}</div>
        ` : ''}
      </div>
      <div class="skill-actions-new">
        ${levelControlHtml}
        ${equipBtnHtml}
      </div>
    `;
  };

  // ==================== \u79CD\u65CF\u68CB\u5B50\u6536\u85CF\u5F39\u7A97 ====================

  // 16\u4E2A\u79CD\u65CF\u7684\u5B8C\u6574\u5217\u8868（\u6309\u4F4D\u9636\u4ECE\u9AD8\u5230\u4F4E\u6392\u5217）
  const ALL_RACES = [
    { name: '\u795E\u7075\u79CD', rank: 1, icon: 'ri-sun-line' },
    { name: '\u5E7B\u60F3\u79CD', rank: 2, icon: 'ri-ghost-line' },
    { name: '\u7CBE\u7075\u79CD', rank: 3, icon: 'ri-sparkling-2-line' },
    { name: '\u9F99\u7CBE\u79CD', rank: 4, icon: 'ri-fire-line' },
    { name: '\u5DE8\u4EBA\u79CD', rank: 5, icon: 'ri-user-6-line' },
    { name: '\u5929\u7FFC\u79CD', rank: 6, icon: 'ri-flutter-line' },
    { name: '\u68EE\u7CBE\u79CD', rank: 7, icon: 'ri-leaf-line' },
    { name: '\u5996\u9B54\u79CD', rank: 8, icon: 'ri-skull-2-line' },
    { name: '\u5996\u7CBE\u79CD', rank: 9, icon: 'ri-magic-line' },
    { name: '\u673A\u51EF\u79CD', rank: 10, icon: 'ri-robot-line' },
    { name: '\u5730\u7CBE\u79CD', rank: 11, icon: 'ri-tools-line' },
    { name: '\u5438\u8840\u79CD', rank: 12, icon: 'ri-drop-line' },
    { name: '\u6708\u548F\u79CD', rank: 13, icon: 'ri-moon-line' },
    { name: '\u517D\u4EBA\u79CD', rank: 14, icon: 'ri-bear-smile-line' },
    { name: '\u6D77\u6816\u79CD', rank: 15, icon: 'ri-water-flash-line' },
    { name: '\u4EBA\u7C7B\u79CD', rank: 16, icon: 'ri-user-heart-line' }
  ];

  /**
   * \u663E\u793A\u79CD\u65CF\u68CB\u5B50\u6536\u85CF\u5F39\u7A97
   * @param {object} \u79CD\u65CF\u68CB\u5B50\u6536\u85CF - \u5DF2\u6536\u85CF\u7684\u79CD\u65CF\u68CB\u5B50\u5BF9\u8C61
   */
  const showRaceChessPopup = (\u79CD\u65CF\u68CB\u5B50\u6536\u85CF) => {
    const { $ } = getCore();

    // \u79FB\u9664\u5DF2\u5B58\u5728\u7684\u5F39\u7A97
    $(`#${SCRIPT_ID}-popup`).remove();

    // \u8BA1\u7B97\u6536\u85CF\u8FDB\u5EA6
    const collectedCount = Object.keys(\u79CD\u65CF\u68CB\u5B50\u6536\u85CF).filter(k => \u79CD\u65CF\u68CB\u5B50\u6536\u85CF[k] === true).length;

    // \u6784\u5EFA\u79CD\u65CF\u5217\u8868HTML
    const raceListHtml = ALL_RACES.map(race => {
      const isCollected = \u79CD\u65CF\u68CB\u5B50\u6536\u85CF[race.name] === true;
      const statusClass = isCollected ? 'collected' : 'not-collected';
      const statusIcon = isCollected ? 'ri-checkbox-circle-fill' : 'ri-checkbox-blank-circle-line';
      const statusText = isCollected ? 'Đã thu thập' : 'Chưa nhận được';
      const raceDisplayName = translateStatusBarRuntimeText(race.name);

      return `
        <div class="race-item ${statusClass}">
          <div class="race-rank">#${race.rank}</div>
          <div class="race-icon"><i class="${race.icon}"></i></div>
          <div class="race-info">
            <div class="race-name">${raceDisplayName}</div>
          </div>
          <div class="race-status">
            <i class="${statusIcon}"></i>
            <span>${statusText}</span>
          </div>
        </div>
      `;
    }).join('');

    const popupHtml = `
      <div id="${SCRIPT_ID}-popup" class="fusion-popup-overlay race-chess-popup">
        <div class="race-chess-card">
          <button class="popup-close" type="button" title="Đóng" aria-label="Đóng"><i class="ri-close-line" aria-hidden="true"></i></button>
          <div class="race-chess-header">
            <div class="race-chess-title">
              <i class="ri-gamepad-line"></i>
              <span>Bộ sưu tập quân cờ chủng tộc</span>
            </div>
            <div class="race-chess-progress">
              <span class="progress-text">${collectedCount} / 16</span>
              <div class="progress-bar">
                <div class="progress-fill" style="width: ${(collectedCount / 16) * 100}%"></div>
              </div>
            </div>
          </div>
          <div class="race-chess-list">
            ${raceListHtml}
          </div>
          <div class="race-chess-footer">
            <div class="footer-hint">
              <i class="ri-information-line"></i>
              <span>Thu thập đủ 16 quân cờ chủng tộc là có thể khiêu chiến Tetto</span>
            </div>
          </div>
        </div>
      </div>
    `;

    $(`#${SCRIPT_ID}-panel`).append(popupHtml);

    // \u7ED1\u5B9A\u5173\u95ED\u4E8B\u4EF6
    $(`#${SCRIPT_ID}-popup`).on('click', function (e) {
      if (e.target === this || $(e.target).closest('.popup-close').length) {
        $(this).remove();
      }
    });
  };

  /**
   * \u663E\u793A\u672B\u65E5\u65F6\u949F\u5F39\u7A97（\u5927\u660E\u5FD7\u5F02）
   */
  const showDoomClockPopup = (data) => {
    const { $ } = getCore();
    if (!isDaMingWorldView(data)) return;
    $(`#${SCRIPT_ID}-popup`).remove();

    const \u672B\u65E5\u65F6\u949F = data.\u672B\u65E5\u65F6\u949F || {};
    const points = Math.max(0, Math.min(1000, parseInt(\u672B\u65E5\u65F6\u949F.\u5F53\u524D\u70B9\u6570, 10) || 0));
    const \u72B6\u6001 = \u672B\u65E5\u65F6\u949F.\u72B6\u6001 || '\u915D\u917F\u4E2D';
    const \u7F34\u6E05 = \u672B\u65E5\u65F6\u949F.\u7F34\u6E05 || {};
    const \u529F\u4E1A\u6B21\u6570 = parseInt(\u672B\u65E5\u65F6\u949F.\u529F\u4E1A\u6B21\u6570, 10) || 0;
    const \u5DF2\u9547\u529F\u4E1A = Array.isArray(\u672B\u65E5\u65F6\u949F.\u5DF2\u9547\u529F\u4E1A) ? \u672B\u65E5\u65F6\u949F.\u5DF2\u9547\u529F\u4E1A : [];
    const NAMES = ['\u5C81\u8FDC', '\u8352', '\u5353\u7167', '\u6F58\u5357\u541B', '\u767E\u91CC\u6E0A'];
    const NAME_DISPLAY = {
      '\u5C81\u8FDC': 'Tuế Viễn',
      '\u8352': 'Hoang',
      '\u5353\u7167': 'Trác Chiếu',
      '\u6F58\u5357\u541B': 'Phan Nam Quân',
      '\u767E\u91CC\u6E0A': 'Bách Lý Uyên'
    };
    const killed = NAMES.filter(n => \u7F34\u6E05[n] === true).length;
    const angle = 180 * (1 - points / 1000);
    const \u72B6\u6001Label = \u72B6\u6001 === '\u5B8C\u6574\u4F53\u964D\u4E34' ? 'Thi Tiên Vạn Nghiệp · thể hoàn chỉnh đã giáng thế'
      : (\u72B6\u6001 === '\u4E0D\u5B8C\u6574\u4F53\u964D\u4E34' ? 'Thi Tiên Vạn Nghiệp · thân khuyết thiếu giáng thế' : 'Vạn nghiệp chưa giáng · thi kiếp âm thầm cuộn dâng');

    // —— \u5934\u90E8\u8BA1\u7B97：\u5371\u673A\u914D\u8272 / \u8FDB\u5EA6\u73AF / \u523B\u5EA6 ——
    const doomP = points / 1000;
    const RING_C = 2 * Math.PI * 25; // \u8FDB\u5EA6\u73AF\u5468\u957F（r=25）
    const ringOffset = (RING_C * (1 - doomP)).toFixed(2);
    const dangerColor = points >= 800 ? '#ff6f61' : (points >= 500 ? '#ffce6b' : '#b9a7e8');
    const stateTag = \u72B6\u6001 === '\u5B8C\u6574\u4F53\u964D\u4E34' ? 'Hoàn chỉnh giáng thế'
      : (\u72B6\u6001 === '\u4E0D\u5B8C\u6574\u4F53\u964D\u4E34' ? 'Khuyết thiếu giáng thế' : 'Đang ủ thành');
    const ticksHtml = Array.from({ length: 12 }, (_, i) => {
      const major = i % 3 === 0;
      return `<line class="doom-tick ${major ? 'major' : ''}" x1="12" y1="3.4" x2="12" y2="${major ? '4.8' : '4.2'}" transform="rotate(${i * 30} 12 12)"/>`;
    }).join('');

    const rosterHtml = NAMES.map(n => {
      const done = \u7F34\u6E05[n] === true;
      return `
        <div class="race-item ${done ? 'collected' : 'not-collected'}">
          <div class="race-icon"><i class="${done ? 'ri-skull-2-fill' : 'ri-user-3-line'}"></i></div>
          <div class="race-info"><div class="race-name">${NAME_DISPLAY[n] || n}</div></div>
          <div class="race-status">
            <i class="${done ? 'ri-checkbox-circle-fill' : 'ri-checkbox-blank-circle-line'}"></i>
            <span>${done ? 'Đã tru diệt' : 'Còn sống'}</span>
          </div>
        </div>`;
    }).join('');

    const deedsHtml = \u5DF2\u9547\u529F\u4E1A.length
      ? \u5DF2\u9547\u529F\u4E1A.slice().reverse().map(d => `<div class="doom-deed"><i class="ri-sword-line"></i><span>${translateStatusBarRuntimeText(String(d))}</span></div>`).join('')
      : `<div class="doom-deed doom-deed-empty">Chưa có công trấn kiếp</div>`;

    const popupHtml = `
      <div id="${SCRIPT_ID}-popup" class="fusion-popup-overlay doom-clock-popup">
        <div class="race-chess-card">
          <button class="popup-close" type="button" title="Đóng" aria-label="Đóng"><i class="ri-close-line" aria-hidden="true"></i></button>
          <div class="race-chess-header">
            <div class="doom-header-glow" aria-hidden="true"></div>
            <span class="doom-state-tag" style="--dc:${dangerColor};">${stateTag}</span>
            <div class="doom-clock-main">
              <div class="doom-clock-dial">
                <svg class="doom-ring" viewBox="0 0 56 56">
                  <circle class="doom-ring-track" cx="28" cy="28" r="25"/>
                  <circle class="doom-ring-fill" cx="28" cy="28" r="25" style="stroke:${dangerColor};stroke-dasharray:${RING_C.toFixed(2)};stroke-dashoffset:${ringOffset};"/>
                </svg>
                <svg class="doom-face-svg" viewBox="0 0 24 24" fill="none" stroke-linecap="round" stroke-linejoin="round">
                  <circle class="doom-rim" cx="12" cy="12" r="9"/>
                  ${ticksHtml}
                  <line class="doom-hand" x1="12" y1="13.6" x2="12" y2="5" transform="rotate(${angle} 12 12)" style="stroke:${dangerColor};"/>
                  <circle class="doom-pivot" cx="12" cy="12" r="1.2" style="fill:${dangerColor};"/>
                </svg>
              </div>
              <div class="doom-clock-meta">
                <div class="doom-clock-points">Thi kiếp <b>${points}</b><span>/ 1000</span></div>
                <div class="doom-clock-state">${\u72B6\u6001Label}</div>
                <div class="doom-clock-bar"><span style="width:${(doomP * 100).toFixed(1)}%;background:${dangerColor};color:${dangerColor};"></span></div>
              </div>
            </div>
          </div>
          <div class="race-chess-list">
            <div class="doom-section-title">Lục Sinh Ngũ Thế · đã tru diệt ${killed} / 5</div>
            ${rosterHtml}
            <div class="doom-section-title">Trấn kiếp nghĩa cử · đã thành ${\u529F\u4E1A\u6B21\u6570} việc</div>
            ${deedsHtml}
          </div>
          <div class="race-chess-footer">
            <div class="footer-hint"><i class="ri-information-line"></i><span>Kỳ hạn Thi Tiên Vạn Nghiệp giáng thế đang ngày một sâu theo dòng thời gian. Tru diệt Lục Sinh Ngũ Thế có thể chặt gốc, bẻ thế của nó; thực hiện nghĩa cử trấn kiếp cũng có thể phần nào trì hoãn kiếp số. Nếu kiếp số đầy, thể hoàn chỉnh sẽ giáng thế sớm; nếu chống đỡ tròn ba năm mà kiếp số chưa đầy, kẻ giáng thế cũng chỉ còn thân khuyết thiếu.</span></div>
          </div>
        </div>
      </div>`;

    $(`#${SCRIPT_ID}-panel`).append(popupHtml);
    $(`#${SCRIPT_ID}-popup`).on('click', function (e) {
      if (e.target === this || $(e.target).closest('.popup-close').length) {
        $(this).remove();
      }
    });
  };

  // \u66B4\u9732\u5F39\u7A97\u65B9\u6CD5\u548C\u56FE\u6807\u7CFB\u7EDF\u5230\u5168\u5C40
  window[SCRIPT_ID + "_showPopup"] = showDetailPopup;
  window[SCRIPT_ID + "_SkillIcons"] = SkillIcons;
  window[SCRIPT_ID + "_GameIcons"] = GameIcons;

  // ==================== Popup cửa hàng đặc chất ====================
  const EQUIP_SHOP_SOURCE_URLS = Object.freeze([
    'https://cdn.jsdelivr.net/gh/abcxyzeric/Hanh-lang-sang-the@6923797/dist/V20261219/start_equipment_shop_v1_3.json',
    'https://testingcf.jsdelivr.net/gh/abcxyzeric/Hanh-lang-sang-the@6923797/dist/V20261219/start_equipment_shop_v1_3.json',
    'https://cdn.jsdelivr.net/gh/abcxyzeric/Hanh-lang-sang-the@6923797/dist/V20261219/start_equipment_shop.json',
    'https://testingcf.jsdelivr.net/gh/abcxyzeric/Hanh-lang-sang-the@6923797/dist/V20261219/start_equipment_shop.json',
    './start_equipment_shop_v1_3.json',
    './start_equipment_shop.json'
  ]);
  const EQUIP_SHOP_DEFAULT_PRICE_MAP = Object.freeze({
    \u666E\u901A: 0,
    \u7CBE\u826F: 1,
    \u7A00\u6709: 5,
    \u5353\u8D8A: 20,
    \u4F20\u8BF4: 35,
    \u53F2\u8BD7: 50,
    \u795E\u8BDD: 70
  });
  const EQUIP_SHOP_QUALITY_ORDER = Object.freeze(['\u666E\u901A', '\u7CBE\u826F', '\u7A00\u6709', '\u5353\u8D8A', '\u4F20\u8BF4', '\u53F2\u8BD7', '\u795E\u8BDD']);
  const EQUIP_SHOP_TYPE_ORDER = Object.freeze(['\u6B66\u5668', '\u9632\u5177', '\u9996\u9970']);
  const EQUIP_SHOP_QUALITY_RANK = Object.freeze(
    Object.fromEntries(EQUIP_SHOP_QUALITY_ORDER.map((q, idx) => [q, idx]))
  );
  const EQUIP_SHOP_TYPE_RANK = Object.freeze(
    Object.fromEntries(EQUIP_SHOP_TYPE_ORDER.map((q, idx) => [q, idx]))
  );
  let _equipShopCache = null;
  let _equipShopLoadingPromise = null;

  const equipShopToFiniteNumber = (value, fallback = null) => {
    if (typeof value === 'number') return Number.isFinite(value) ? value : fallback;
    if (typeof value === 'string') {
      const trimmed = value.trim();
      if (!trimmed) return fallback;
      const parsed = Number(trimmed);
      return Number.isFinite(parsed) ? parsed : fallback;
    }
    return fallback;
  };

  const readEquipShopField = (obj, keys, fallback = '') => {
    if (!obj || typeof obj !== 'object' || Array.isArray(obj)) return fallback;
    for (const key of keys) {
      if (!key) continue;
      if (Object.prototype.hasOwnProperty.call(obj, key)) {
        const value = obj[key];
        if (value !== undefined && value !== null && String(value).trim() !== '') return value;
      }
    }
    return fallback;
  };

  const normalizeEquipShopMappedValue = (value, map) => {
    const raw = String(value ?? '').trim();
    return map[raw] || raw;
  };

  const EQUIP_SHOP_TYPE_INPUT_MAP = Object.freeze({
    'Vũ khí': '\u6B66\u5668',
    'Giáp': '\u9632\u5177',
    'Trang sức': '\u9996\u9970'
  });
  const EQUIP_SHOP_SLOT_INPUT_MAP = Object.freeze({
    'Tay chính': '\u4E3B\u624B',
    'Tay phụ': '\u526F\u624B',
    'Giáp vai': '\u62A4\u80A9',
    'Áo': '\u4E0A\u8863',
    'Đai lưng': '\u8170\u5E26',
    'Quần': '\u4E0B\u88C5',
    'Giày': '\u978B\u5B50',
    'Nhẫn': '\u6212\u6307',
    'Vòng tay': '\u624B\u956F',
    'Dây chuyền': '\u9879\u94FE',
    'Đặc biệt': '\u7279\u6B8A'
  });
  const EQUIP_SHOP_BONUS_INPUT_MAP = Object.freeze({
    'Sức mạnh': '\u529B\u91CF',
    'Nhanh nhẹn': '\u654F\u6377',
    'Thể chất': '\u4F53\u8D28',
    'Trí lực': '\u667A\u529B',
    'Cảm nhận': '\u611F\u77E5',
    'Cảm giác': '\u611F\u77E5',
    'Mị lực': '\u9B45\u529B',
    'Toàn kỹ năng': '\u5168\u6280\u80FD',
    'Cơ bản': '\u57FA\u7840',
    'Nền tảng': '\u57FA\u7840',
    'Chuyển chức': '\u8F6C\u804C',
    'Chuyển nghề': '\u8F6C\u804C',
    'Nâng cao': '\u8FDB\u9636',
    'Tiến giai': '\u8FDB\u9636',
    'Tuyệt sát': '\u5FC5\u6740',
    'Tất sát': '\u5FC5\u6740',
    'Áo nghĩa': '\u5965\u4E49',
    'Tỉ lệ chí mạng': '\u66B4\u51FB\u7387',
    'Sát thương chí mạng': '\u66B4\u51FB\u4F24\u5BB3',
    'Giới hạn sinh lực': '\u751F\u547D\u503C\u4E0A\u9650'
  });
  const normalizeEquipShopTypeName = (value) => normalizeEquipShopMappedValue(value, EQUIP_SHOP_TYPE_INPUT_MAP);
  const normalizeEquipShopSlotName = (value) => normalizeEquipShopMappedValue(value, EQUIP_SHOP_SLOT_INPUT_MAP);
  const normalizeEquipShopBonusKey = (value) => normalizeEquipShopMappedValue(value, EQUIP_SHOP_BONUS_INPUT_MAP);

  const normalizeEquipShopBonusMap = (bonusMap) => {
    if (!bonusMap || typeof bonusMap !== 'object' || Array.isArray(bonusMap)) return {};
    const normalized = {};
    Object.entries(bonusMap).forEach(([key, rawValue]) => {
      const cleanKey = String(key || '').trim();
      if (!cleanKey) return;
      const val = equipShopToFiniteNumber(rawValue, null);
      if (val === null) return;
      normalized[normalizeEquipShopBonusKey(cleanKey)] = val;
    });
    return normalized;
  };

  const normalizeEquipShopItem = (rawItem, index, defaultPrices) => {
    if (!rawItem || typeof rawItem !== 'object' || Array.isArray(rawItem)) return null;
    const quality = normalizeQualityName(String(readEquipShopField(rawItem, ['\u54C1\u8D28', 'Phẩm chất', 'Chất lượng'], '')).trim());
    if (!EQUIP_SHOP_QUALITY_ORDER.includes(quality)) return null;
    const type = normalizeEquipShopTypeName(readEquipShopField(rawItem, ['\u7C7B\u578B', '\u5206\u7C7B', 'Loại', 'Phân loại'], '')) || '\u6B66\u5668';
    const slot = normalizeEquipShopSlotName(readEquipShopField(rawItem, ['\u90E8\u4F4D', 'Vị trí'], '')) || (type === '\u9996\u9970' ? '\u6212\u6307' : type === '\u9632\u5177' ? '\u4E0A\u8863' : '\u4E3B\u624B');
    const level = Math.max(1, Math.floor(equipShopToFiniteNumber(readEquipShopField(rawItem, ['\u7B49\u7EA7', 'Cấp'], 1), 1) || 1));
    const grade = Math.max(0, Math.floor(equipShopToFiniteNumber(readEquipShopField(rawItem, ['\u54C1\u7EA7', 'Cấp bậc'], 0), 0) || 0));
    const rawPrice = equipShopToFiniteNumber(readEquipShopField(rawItem, ['\u552E\u4EF7RP', 'Giá RP'], null), null);
    const fallbackPrice = equipShopToFiniteNumber(defaultPrices[quality], 0) || 0;
    const price = Math.max(0, Math.round(rawPrice === null ? fallbackPrice : rawPrice));
    const rawTags = readEquipShopField(rawItem, ['\u6807\u7B7E', 'Nhãn'], []);
    const tags = Array.isArray(rawTags)
      ? [...new Set(rawTags.map(tag => String(tag || '').trim()).filter(Boolean))]
      : (Array.isArray(rawItem['Nhãn']) ? [...new Set(rawItem['Nhãn'].map(tag => String(tag || '').trim()).filter(Boolean))] : []);

    return {
      id: String(rawItem.id || `${type}_${slot}_${index + 1}`).trim() || `${type}_${slot}_${index + 1}`,
      '\u5206\u7C7B': normalizeEquipShopTypeName(readEquipShopField(rawItem, ['\u5206\u7C7B', 'Phân loại', 'Loại'], type)) || type,
      '\u7C7B\u578B': type,
      '\u90E8\u4F4D': slot,
      '\u540D\u79F0': String(readEquipShopField(rawItem, ['\u540D\u79F0', 'Tên'], `Trang bị chưa đặt tên ${index + 1}`)).trim() || `Trang bị chưa đặt tên ${index + 1}`,
      '\u54C1\u8D28': quality,
      '\u7B49\u7EA7': level,
      '\u54C1\u7EA7': grade,
      '\u6807\u7B7E': tags,
      '\u5C5E\u6027\u52A0\u6210': normalizeEquipShopBonusMap(readEquipShopField(rawItem, ['\u5C5E\u6027\u52A0\u6210', 'Cộng thuộc tính'], {})),
      '\u6548\u679C': String(readEquipShopField(rawItem, ['\u6548\u679C', 'Hiệu ứng'], '')).trim(),
      '\u7ECF\u5178\u6548\u679C': String(readEquipShopField(rawItem, ['\u7ECF\u5178\u6548\u679C', 'Hiệu ứng cổ điển'], readEquipShopField(rawItem, ['\u6548\u679C', 'Hiệu ứng'], ''))).trim(),
      '\u65B0\u7248\u6548\u679C': String(readEquipShopField(rawItem, ['\u65B0\u7248\u6548\u679C', 'Hiệu ứng mới'], readEquipShopField(rawItem, ['\u6548\u679C', 'Hiệu ứng'], ''))).trim(),
      '\u63CF\u8FF0': String(readEquipShopField(rawItem, ['\u63CF\u8FF0', 'Mô tả'], '')).trim(),
      '\u552E\u4EF7RP': price
    };
  };

  const sortEquipShopItems = (items) => {
    return (items || []).slice().sort((a, b) => {
      const typeDiff = (EQUIP_SHOP_TYPE_RANK[a.\u7C7B\u578B] ?? 999) - (EQUIP_SHOP_TYPE_RANK[b.\u7C7B\u578B] ?? 999);
      if (typeDiff !== 0) return typeDiff;
      const qualityDiff = (EQUIP_SHOP_QUALITY_RANK[a.\u54C1\u8D28] ?? 999) - (EQUIP_SHOP_QUALITY_RANK[b.\u54C1\u8D28] ?? 999);
      if (qualityDiff !== 0) return qualityDiff;
      const levelDiff = (parseInt(a.\u7B49\u7EA7, 10) || 0) - (parseInt(b.\u7B49\u7EA7, 10) || 0);
      if (levelDiff !== 0) return levelDiff;
      const priceDiff = (parseInt(a.\u552E\u4EF7RP, 10) || 0) - (parseInt(b.\u552E\u4EF7RP, 10) || 0);
      if (priceDiff !== 0) return priceDiff;
      return String(a.\u540D\u79F0 || '').localeCompare(String(b.\u540D\u79F0 || ''), 'zh-Hans-CN');
    });
  };

  const normalizeEquipShopPayload = (payload) => {
    const defaultPricesRaw = payload && typeof payload === 'object' && !Array.isArray(payload)
      ? (payload['\u9ED8\u8BA4\u552E\u4EF7RP'] || payload.defaultPrices || payload['Giá mặc định RP'] || payload['Giá mặc định'] || {})
      : {};
    const mergedDefaultPrices = { ...EQUIP_SHOP_DEFAULT_PRICE_MAP };
    if (defaultPricesRaw && typeof defaultPricesRaw === 'object' && !Array.isArray(defaultPricesRaw)) {
      Object.entries(defaultPricesRaw).forEach(([key, val]) => {
        const quality = normalizeQualityName(String(key || '').trim());
        const price = equipShopToFiniteNumber(val, null);
        if (!quality || price === null) return;
        mergedDefaultPrices[quality] = Math.max(0, Math.round(price));
      });
    }
    const rawItems = Array.isArray(payload?.items) ? payload.items : [];
    const normalizedItems = sortEquipShopItems(
      rawItems
        .map((item, idx) => normalizeEquipShopItem(item, idx, mergedDefaultPrices))
        .filter(Boolean)
    );
    return {
      version: String(payload?.version || '').trim(),
      updatedAt: String(payload?.updatedAt || '').trim(),
      defaultPrices: mergedDefaultPrices,
      items: normalizedItems
    };
  };

  const loadEquipShopData = async (forceRefresh = false) => {
    if (!forceRefresh && _equipShopCache?.items?.length) return _equipShopCache;
    if (!forceRefresh && _equipShopLoadingPromise) return _equipShopLoadingPromise;

    _equipShopLoadingPromise = (async () => {
      let lastError = null;
      for (let i = 0; i < EQUIP_SHOP_SOURCE_URLS.length; i++) {
        const targetUrl = EQUIP_SHOP_SOURCE_URLS[i];
        try {
          const response = await fetch(targetUrl, { method: 'GET', mode: 'cors', credentials: 'omit', cache: 'no-store' });
          if (!response.ok) throw new Error(`HTTP ${response.status}`);
          const payload = await response.json();
          const normalized = normalizeEquipShopPayload(payload);
          if (!normalized.items.length) throw new Error('Dữ liệu cửa hàng trang bị đang rỗng');
          const loaded = { ...normalized, sourceUrl: targetUrl };
          _equipShopCache = loaded;
          return loaded;
        } catch (error) {
          lastError = error;
        }
      }
      throw lastError || new Error('Tải cửa hàng trang bị thất bại');
    })();

    try {
      return await _equipShopLoadingPromise;
    } finally {
      _equipShopLoadingPromise = null;
    }
  };

  const formatEquipShopBonusesText = (bonusMap) => {
    const entries = Object.entries(bonusMap || {}).filter(([, v]) => Number.isFinite(Number(v)));
    if (!entries.length) return 'Không';
    const order = ['\u529B\u91CF', '\u654F\u6377', '\u4F53\u8D28', '\u667A\u529B', '\u611F\u77E5', '\u9B45\u529B', '\u751F\u547D\u503C\u4E0A\u9650', '\u7269\u7406\u51CF\u4F24', '\u9B54\u6CD5\u51CF\u4F24', '\u66B4\u51FB\u7387', '\u66B4\u51FB\u4F24\u5BB3'];
    const rankMap = Object.fromEntries(order.map((k, idx) => [k, idx]));
    return entries
      .slice()
      .sort((a, b) => (rankMap[a[0]] ?? 999) - (rankMap[b[0]] ?? 999))
      .map(([k, raw]) => {
        const num = Number(raw);
        const val = Number.isInteger(num) ? num : Number(num.toFixed(2));
        return `${translateStatusBarRuntimeText(k)}${val > 0 ? '+' : ''}${val}`;
      })
      .join(' / ');
  };

  const getEquipShopTypeIcon = (type) => {
    if (type === '\u6B66\u5668') return 'ri-sword-line';
    if (type === '\u9632\u5177') return 'ri-shield-line';
    if (type === '\u9996\u9970') return 'ri-vip-diamond-line';
    return 'ri-apps-2-line';
  };

  const buildEquipShopNameStyle = (quality) => {
    const color = getQualityColor(quality || '\u666E\u901A');
    if (typeof color === 'string' && color.includes('gradient')) {
      return `background:${color};-webkit-background-clip:text;-webkit-text-fill-color:transparent;color:transparent;`;
    }
    return `color:${color};`;
  };

  const EQUIP_SHOP_QUALITY_SOLID_COLOR_MAP = Object.freeze({
    \u666E\u901A: '#2d3436',
    \u7CBE\u826F: '#0047ab',
    \u7A00\u6709: '#9b59b6',
    \u5353\u8D8A: '#e84393',
    \u4F20\u8BF4: '#e67e22',
    \u53F2\u8BD7: '#c9a227',
    \u795E\u8BDD: '#e84393'
  });

  const EQUIP_SHOP_QUALITY_BADGE_BG_MAP = Object.freeze({
    \u666E\u901A: 'rgba(45,52,54,0.10)',
    \u7CBE\u826F: 'rgba(0,71,171,0.12)',
    \u7A00\u6709: 'rgba(155,89,182,0.14)',
    \u5353\u8D8A: 'rgba(232,67,147,0.15)',
    \u4F20\u8BF4: 'rgba(230,126,34,0.15)',
    \u53F2\u8BD7: 'rgba(201,162,39,0.16)',
    \u795E\u8BDD: 'rgba(232,25,139,0.16)'
  });

  const getEquipShopQualityStyle = (quality) => {
    const qualityKey = EQUIP_SHOP_QUALITY_ORDER.includes(quality) ? quality : '\u666E\u901A';
    const solidColor = EQUIP_SHOP_QUALITY_SOLID_COLOR_MAP[qualityKey] || EQUIP_SHOP_QUALITY_SOLID_COLOR_MAP['\u666E\u901A'];
    const badgeBg = EQUIP_SHOP_QUALITY_BADGE_BG_MAP[qualityKey] || EQUIP_SHOP_QUALITY_BADGE_BG_MAP['\u666E\u901A'];
    return {
      borderColor: solidColor,
      nameStyle: buildEquipShopNameStyle(qualityKey),
      badgeStyle: `border-color:${solidColor}66;color:${solidColor};background:${badgeBg};`
    };
  };

  const getEquipShopItemEffect = (item, data = null) => {
    if (!item || typeof item !== 'object') return '';
    const currentData = data || fetchLatestMvuData();
    const effectKey = getCombatValueMode(currentData) === 'new' ? '\u65B0\u7248\u6548\u679C' : '\u7ECF\u5178\u6548\u679C';
    return String(item[effectKey] ?? item.\u6548\u679C ?? '').trim();
  };

  const buildEquipShopPurchaseRecord = (item, currentData = fetchLatestMvuData()) => {
    const equip = {
      \u7C7B\u578B: item.\u7C7B\u578B,
      \u90E8\u4F4D: item.\u90E8\u4F4D,
      \u88C5\u5907\u7BB1: true,
      \u540D\u79F0: item.\u540D\u79F0,
      \u54C1\u8D28: item.\u54C1\u8D28,
      \u7B49\u7EA7: Math.max(1, parseInt(item.\u7B49\u7EA7, 10) || 1),
      \u54C1\u7EA7: Math.max(0, parseInt(item.\u54C1\u7EA7, 10) || 0),
      \u5F3A\u5316\u7B49\u7EA7: 0,
      \u5C5E\u6027\u52A0\u6210: _.cloneDeep(item.\u5C5E\u6027\u52A0\u6210 || {}),
      \u6548\u679C: getEquipShopItemEffect(item, currentData),
      \u63CF\u8FF0: String(item.\u63CF\u8FF0 || ''),
      \u6807\u7B7E: Array.isArray(item.\u6807\u7B7E) ? [...item.\u6807\u7B7E] : []
    };

    if (equip.\u7C7B\u578B === '\u6B66\u5668') {
      const weaponBase = calcWeaponBase(equip, currentData?.\u4EBA\u7269?.\u7B49\u7EA7, currentData);
      if (weaponBase) {
        equip.\u4F24\u5BB3\u9AB0 = weaponBase.\u4F24\u5BB3\u9AB0;
        equip.\u7B49\u7EA7\u7CFB\u6570 = weaponBase.\u7B49\u7EA7\u7CFB\u6570;
        equip.\u56FA\u5B9A\u4F24\u5BB3 = weaponBase.\u56FA\u5B9A\u4F24\u5BB3;
      }
    } else if (equip.\u7C7B\u578B === '\u9632\u5177') {
      equip.\u9632\u5FA1\u529B = calcArmorDefense(equip, equip.\u90E8\u4F4D);
    } else if (equip.\u7C7B\u578B === '\u9996\u9970') {
      equip.\u9632\u5FA1\u529B = calcAccessoryDefense(equip, equip.\u90E8\u4F4D);
    }
    return equip;
  };

  const buildEquipShopPurchaseKey = (\u88C5\u5907\u5217\u8868, item) => {
    const rawBase = String(item?.id || item?.\u540D\u79F0 || 'shop_item').trim();
    const safeBase = rawBase
      .replace(/[\u0000-\u001f]/g, '')
      .replace(/[~\\/#?[\]%]/g, '_')
      .replace(/\s+/g, '_')
      .replace(/_+/g, '_')
      .replace(/^_+|_+$/g, '') || 'shop_item';
    let idx = 1;
    let key = `${safeBase}_${idx}`;
    while ((\u88C5\u5907\u5217\u8868 || {})[key]) {
      idx += 1;
      key = `${safeBase}_${idx}`;
    }
    return key;
  };

  // WILD_HOST_BEGIN
  function openWildFrame(doc, session, commit, back = null) {
    if (doc === document && window.parent !== window) {
      try { if (window.parent.document.body) doc = window.parent.document; } catch { /* Dùng document hiện tại nếu cross-origin */ }
    }
    if (doc.getElementById('dnf-wild-frame')) return;
    const origin = 'https://abcxyzeric.github.io';
    const token = Array.from(crypto.getRandomValues(new Uint32Array(4))).join('-');
    const dialog = doc.createElement('dialog');
    dialog.id = 'dnf-wild-frame';
    dialog.setAttribute('aria-label', 'Sổ Bài Định Mệnh');
    dialog.style.cssText = 'position:fixed;inset:0;margin:0;padding:0;border:0;border-radius:0;width:100%;height:100%;height:100dvh;max-width:none;max-height:none;box-sizing:border-box;background:#f6f2e5;color:#453624;overflow:hidden;overscroll-behavior:none';
    const screen = doc.createElement('div');
    screen.style.cssText = 'position:relative;width:100%;height:100%;background:#f6f2e5;overflow:hidden';
    dialog.appendChild(screen);
    screen.innerHTML = '<div style="position:absolute;inset:0;z-index:1;background:#f6f2e5;text-align:center;padding-top:24vh;font:15px/2 sans-serif"><strong></strong><br><button type="button" style="background:none;border:1px solid #ad9a72;color:#654d27;padding:6px 18px;border-radius:14px;cursor:pointer">Quay lại</button></div><iframe title="Sổ Bài Định Mệnh" style="display:block;width:100%;height:100%;border:0;margin:0"></iframe>';
    const frame = dialog.querySelector('iframe');
    const label = dialog.querySelector('strong');
    const cancel = dialog.querySelector('button');
    label.textContent = 'Đang mở Sổ Bài Định Mệnh…';
    let busy = false, port, ready = false;
    const timeout = setTimeout(() => { label.textContent = 'Kết nối quá thời gian, vui lòng kiểm tra mạng rồi vào lại'; }, 20000);
    const scrollLock = doc.createElement('style');
    scrollLock.textContent = 'html:has(#dnf-wild-frame[open]), body:has(#dnf-wild-frame[open]) { overflow:hidden !important; overscroll-behavior:none !important; }';
    const close = () => {
      if (!dialog.isConnected) return;
      window.removeEventListener('pagehide', close);
      clearTimeout(timeout);
      port?.close();
      if (doc.fullscreenElement === screen) doc.exitFullscreen().catch(() => {});
      dialog.close();
      scrollLock.remove();
      dialog.remove();
    };
    function leave(state) {
      if (busy) return;
      if (session.mode === 'play' && ready && !doc.defaultView.confirm('Hủy bỏ các thay đổi mở gói và lắp bài chưa xác nhận lần này?')) return;
      close();
      back?.(state);
    }
    cancel.onclick = () => leave();
    dialog.oncancel = e => { e.preventDefault(); leave(); };
    frame.name = token;
    frame.onload = () => {
      if (busy || !dialog.isConnected) return;
      port?.close();
      const channel = new MessageChannel();
      port = channel.port1;
      port.onmessage = async ({ data }) => {
        if (busy || !dialog.isConnected) return;
        clearTimeout(timeout);
        if (data?.type === 'ready') {
          ready = true;
          label.parentElement.hidden = true;
        } else if (data?.type === 'error') {
          label.textContent = data.message;
          label.parentElement.hidden = false;
        } else if (ready && data?.type === 'back') {
          leave(data.state);
        } else if (ready && data?.type === 'submit') {
          busy = true;
          try {
            await commit(data.result);
            close();
          } catch (e) {
            port.postMessage({ type: 'error', message: e.message || 'Lưu thất bại, vui lòng thử lại' });
            busy = false;
          }
        }
      };
      frame.contentWindow.postMessage({ type: 'wild-cards/init-1', token, ...session }, origin, [channel.port2]);
    };
    frame.src = origin + '/Hanh-lang-sang-the/?bridge=1';
    doc.body.appendChild(dialog);
    dialog.showModal();
    doc.head.appendChild(scrollLock);
    window.addEventListener('pagehide', close, { once: true });
    if (!doc.fullscreenElement && doc.fullscreenEnabled && screen.requestFullscreen &&
        doc.defaultView.navigator.userActivation?.isActive !== false) {
      screen.requestFullscreen({ navigationUI: 'hide' }).catch(() => {});
    }
    return close;
  }

  function settleWildCards(result, rp, matched = {}) {
    const { bd, state, active } = result;
    const fail = () => { throw new Error('Sổ bài và bộ bài không nhất quán, vui lòng xác nhận lại'); };
    if (!bd?.['\u5408\u6CD5'] || !Number.isSafeInteger(rp) || rp < 0 || bd.RP?.['\u5269\u4F59'] !== state.rp || state.v !== 3) fail();
    const cards = { ...state.cards };
    const gear = Object.values(state.deck.gear);
    const selected = [...Object.values(state.deck.skills).flat().filter(Boolean), ...state.deck.traits, ...gear];
    const existingTrait = id => state.deck.traits.includes(id) && (matched['\u7279\u8D28']?.[id] || matched['\u707E\u5384']?.[id]);
    if (new Set(selected).size !== selected.length || selected.some(id => !existingTrait(id) && (!Number.isSafeInteger(cards[id]) || cards[id] < 1))) fail();
    if (state.bound.some(id => !state.deck.traits.includes(id))) fail();
    const items = bd['\u91CE\u72D7\u5361\u7EC4']?.['\u88C5\u5907'] || [];
    if (items.length !== gear.length || items.some(g => state.deck.gear[g['\u90E8\u4F4D']] !== g.id)) fail();
    for (const id of gear) if (--cards[id] === 0) delete cards[id];
    const inventory = { ...state, rp, cards, deck: { ...state.deck, gear: {} } };
    delete inventory.deck.reserved;
    return JSON.stringify({ state: inventory, active });
  }
  // WILD_HOST_END

  const wildContext = () => {
    const ctx = getCore().window.SillyTavern?.getContext?.();
    return [ctx?.chatId, ctx?.chat?.length, ctx?.chat?.at(-1)?.swipe_id];
  };
  const wildTargets = person => ({
    '\u7279\u8D28': person.\u7279\u8D28 || {}, '\u707E\u5384': person.\u707E\u5384 || {}, '\u6280\u80FD\u5217\u8868': person.\u6280\u80FD\u6811?.\u6280\u80FD\u5217\u8868 || {}
  });
  const wildLocked = (person, active) => Object.entries(active['\u6280\u80FD\u5217\u8868'])
    .filter(([, name]) => {
      const entry = person.\u6280\u80FD\u6811?.\u6280\u80FD\u5217\u8868?.[name];
      return !entry || (entry.\u540D\u79F0 && entry.\u540D\u79F0 !== name);
    }).map(([id]) => id);

  const mergeWildCards = (data, previous, locked, result) => {
    const { bd, active, state } = result;
    const person = data.\u4EBA\u7269;
    const rp = state.rp;
    if (rp !== Number(person.RP) - state.rpSpent) throw new Error('Số dư RP đã thay đổi, vui lòng vào lại');
    const archive = settleWildCards(result, rp, previous);
    const tree = person.\u6280\u80FD\u6811 ||= { \u6280\u80FD\u5217\u8868: {}, \u603BSP: 0, \u5DF2\u4F7F\u7528SP: 0 };
    const incoming = {
      '\u7279\u8D28': bd['MVU\u7247\u6BB5']['\u4EBA\u7269.\u7279\u8D28'], '\u707E\u5384': bd['MVU\u7247\u6BB5']['\u4EBA\u7269.\u707E\u5384'],
      '\u6280\u80FD\u5217\u8868': convertSkillTreeToMvuFormat(bd['\u5F00\u5C40\u9884\u8BBE'].skillTree, '\u91CE\u72D7').\u6280\u80FD\u5217\u8868
    };
    person.\u7279\u8D28 ||= {};
    person.\u707E\u5384 ||= {};
    const targets = wildTargets(person);
    let skillChanged = false;
    for (const [group, records] of Object.entries(targets)) {
      const old = previous[group] || {}, next = active[group] || {};
      for (const [id, name] of Object.entries(old)) {
        if (locked.includes(id) && next[id] !== name) throw new Error('Ô bài đang bị cốt truyện chiếm dụng, không thể thay đổi');
        if (next[id] === name) continue;
        if (group === '\u6280\u80FD\u5217\u8868') {
          skillChanged = true;
          const skill = records[name];
          const cost = TIER_CONFIG[skill.\u9636\u4F4D]?.SP\u6D88\u8017 || 0;
          const refund = Math.max(0, (skill.\u5F53\u524D\u7B49\u7EA7 || 0) - 1) * cost;
          tree.\u5DF2\u4F7F\u7528SP = Math.max(0, (tree.\u5DF2\u4F7F\u7528SP || 0) - refund);
          delete person.\u4E3B\u52A8\u6280\u80FD\u69FD?.[name];
          delete person.\u89C9\u9192\u6280\u80FD\u69FD?.[name];
        }
        delete records[name];
      }
      for (const [id, name] of Object.entries(next)) {
        if (old[id] === name) continue;
        if (Object.hasOwn(records, name)) throw new Error('Đã có mục trùng tên trong trận「' + name + '」, vui lòng tháo lá bài trùng tên');
        if (!Object.hasOwn(incoming[group], name)) throw new Error('Bộ bài thiếu「' + name + '」');
        records[name] = incoming[group][name];
        if (group === '\u6280\u80FD\u5217\u8868') skillChanged = true;
      }
    }
    if (skillChanged) {
      autoLearnAndEquipSkills(tree, person.\u7B49\u7EA7 || 1, person, data);
      if (getSkillSystemMode(data) === 'combo') {
        data.\u7CFB\u7EDF\u914D\u7F6E.\u7EC4\u5408\u6280\u80FD\u72B6\u6001 = getComboEquipState(data);
        person.\u4E3B\u52A8\u6280\u80FD\u69FD = buildComboActiveMainSlots(data);
        for (const [name, skill] of Object.entries(tree.\u6280\u80FD\u5217\u8868)) {
          if (!skill.\u9636\u4F4D.includes('\u89C9\u9192')) skill.\u662F\u5426\u88C5\u5907 = !!person.\u4E3B\u52A8\u6280\u80FD\u69FD[name];
        }
      }
      syncSkillSlots(tree, person, data);
    }
    const list = person.\u88C5\u5907\u5217\u8868 ||= {};
    for (const item of Object.values(bd['MVU\u7247\u6BB5']['\u4EBA\u7269.\u88C5\u5907\u5217\u8868'] || {})) {
      // Sổ bài xuất mặc định cấp 1; tính sát thương và phòng thủ trang bị mới theo đúng cấp nhân vật lúc kết toán.
      list[buildEquipShopPurchaseKey(list, item)] = buildEquipShopPurchaseRecord({ ...item, \u7B49\u7EA7: person.\u7B49\u7EA7 }, data);
    }
    person.RP = rp;
    data.\u7CFB\u7EDF\u914D\u7F6E.\u91CE\u72D7\u5361\u518C = archive;
  };

  const showWildShop = () => {
    const data = fetchLatestMvuData();
    if (!isHardcoreMode(data)) return;
    const saved = data.\u7CFB\u7EDF\u914D\u7F6E?.\u91CE\u72D7\u5361\u518C;
    let archive;
    try {
      archive = JSON.parse(saved);
      if (!archive?.state?.deck || !archive.active?.['\u6280\u80FD\u5217\u8868']) throw new Error();
    } catch {
      showToast('error', 'Tầng hiện tại không có dữ liệu Sổ bài khả dụng, vui lòng kiểm tra save mở đầu.');
      return;
    }
    const rp = Number(data.\u4EBA\u7269.RP);
    const context = wildContext();
    const locked = wildLocked(data.\u4EBA\u7269, archive.active);
    const traitNames = person => [
      ...Object.entries(person.\u7279\u8D28 || {}).map(([name, v]) => ({ name, side: getTraitTags(v).some(t => t === '\u8D1F\u9762' || t === 'Tiêu cực') ? 'neg' : 'pos' })),
      ...Object.keys(person.\u707E\u5384 || {}).map(name => ({ name, side: 'doom' }))
    ];
    const entries = traitNames(data.\u4EBA\u7269);
    const session = { mode: 'play', raw: archive.state, rp, locked, entries };
    openWildFrame(getPanelDocument(), session, async result => {
      const failure = await enqueueMvuWrite(async () => {
        try {
          if (!isStatusBarMvuBridgeReady()) throw new Error('Cầu nối MVU Việt chưa sẵn sàng');
          const target = { type: 'message', message_id: 'latest' };
          const latest = _.cloneDeep(mvuState.mvu.getMvuData(target));
          const current = prepareStatusBarRuntimeData(latest?.stat_data);
          if (!_.isEqual(context, wildContext()) || !isHardcoreMode(current) ||
              current?.\u7CFB\u7EDF\u914D\u7F6E?.\u91CE\u72D7\u5361\u518C !== saved || Number(current.\u4EBA\u7269.RP) !== rp ||
              !_.isEqual(entries, traitNames(current.\u4EBA\u7269)) || !_.isEqual(locked, wildLocked(current.\u4EBA\u7269, archive.active))) {
            throw new Error('Tầng, bộ bài hoặc RP đã thay đổi, vui lòng hủy rồi vào lại');
          }
          const previous = { ...result.matches, '\u6280\u80FD\u5217\u8868': archive.active['\u6280\u80FD\u5217\u8868'] };
          mergeWildCards(current, previous, locked, result);
          latest.stat_data = restoreStatusBarRuntimeData(current);
          await mvuState.mvu.replaceMvuData(latest, target);
          return null;
        } catch (error) { return error; }
      });
      if (failure) throw failure;
      setTimeout(() => {
        refreshStatusBar();
        showToast('success', 'Bộ bài đã cập nhật, còn lại ' + result.state.rp + ' RP');
      }, 0);
    });
  };

  const showEquipmentShopPopup = async () => {
    if (isHardcoreMode(fetchLatestMvuData())) return showWildShop();
    const { $ } = getCore();
    $(`#${SCRIPT_ID}-popup`).remove();

    const currentRP = parseInt(fetchLatestMvuData()?.\u4EBA\u7269?.RP, 10) || 0;
    const popupHtml = `
      <div id="${SCRIPT_ID}-popup" class="fusion-popup-overlay">
        <div class="ts-popup eqs-popup">
          <button class="ts-close"><i class="ri-close-line"></i></button>
          <div class="ts-header">
            <div class="ts-title"><i class="ri-sword-line"></i> Cửa hàng trang bị</div>
            <div class="ts-rp"><i class="ri-copper-coin-line"></i> <span class="eqs-rp-val">${currentRP}</span> RP</div>
          </div>
          <div class="eqs-tip"><i class="ri-inbox-archive-line"></i> Sau khi mua, trang bị tự động vào hòm trang bị, không ghi đè món đang mặc.</div>
          <div class="eqs-body">
            <div class="eqs-status loading"><i class="ri-loader-4-line"></i> Đang tải cửa hàng trang bị...</div>
          </div>
        </div>
      </div>
    `;
    $(`#${SCRIPT_ID}-panel`).append(popupHtml);

    const $popup = $(`#${SCRIPT_ID}-popup`);
    $popup.on('click', function (e) {
      if (e.target === this || $(e.target).closest('.ts-close').length) {
        $(this).remove();
      }
    });

    let shopData = null;
    try {
      shopData = await loadEquipShopData();
    } catch (error) {
      if (!$popup.length) return;
      $popup.find('.eqs-body').html(`
        <div class="eqs-status error">
          <i class="ri-error-warning-line"></i> Tải cửa hàng trang bị thất bại: ${escapeFusionText(error?.message || 'Lỗi không xác định')}
          <button class="eqs-retry-btn"><i class="ri-refresh-line"></i> Thử lại</button>
        </div>
      `);
      $popup.off('click.eqs-retry').on('click.eqs-retry', '.eqs-retry-btn', function (e) {
        e.stopPropagation();
        showEquipmentShopPopup();
      });
      return;
    }

    if (!$popup.length) return;
    const allItems = Array.isArray(shopData?.items) ? shopData.items : [];
    if (!allItems.length) {
      $popup.find('.eqs-body').html('<div class="eqs-status error"><i class="ri-information-line"></i> Cửa hàng hiện không có trang bị có thể mua.</div>');
      return;
    }

    const typeSet = new Set(allItems.map(item => item.\u7C7B\u578B).filter(Boolean));
    const qualitySet = new Set(allItems.map(item => item.\u54C1\u8D28).filter(Boolean));
    const typeOptions = [...EQUIP_SHOP_TYPE_ORDER.filter(t => typeSet.has(t)), ...Array.from(typeSet).filter(t => !EQUIP_SHOP_TYPE_ORDER.includes(t))];
    const qualityOptions = [...EQUIP_SHOP_QUALITY_ORDER.filter(q => qualitySet.has(q)), ...Array.from(qualitySet).filter(q => !EQUIP_SHOP_QUALITY_ORDER.includes(q))];
    const itemMap = new Map(allItems.map(item => [String(item.id), item]));

    const chipsHtml = (kind, options) => options.map((opt) =>
      `<button type="button" class="eqs-chip" data-filter-kind="${kind}" data-filter-val="${escapeFusionText(opt)}">${escapeFusionText(translateStatusBarRuntimeText(opt))}</button>`
    ).join('');

    $popup.find('.eqs-body').html(`
      <div class="eqs-toolbar">
        <input type="text" class="eqs-search-input" placeholder="Tìm tên trang bị, vị trí, nhãn..." />
        <div class="eqs-filter-row"><span class="eqs-filter-label">Loại</span><div class="eqs-chip-wrap">${chipsHtml('type', typeOptions)}</div></div>
        <div class="eqs-filter-row"><span class="eqs-filter-label">Độ hiếm</span><div class="eqs-chip-wrap">${chipsHtml('quality', qualityOptions)}</div></div>
        <div class="eqs-filter-hint"></div>
      </div>
      <div class="eqs-list-wrap">
        <div class="eqs-list"></div>
      </div>
    `);

    const state = {
      keyword: '',
      type: '',
      quality: '',
      expandedId: ''
    };

    const renderEquipShopList = () => {
      if (!$popup.length) return;
      const latestRP = parseInt(fetchLatestMvuData()?.\u4EBA\u7269?.RP, 10) || 0;
      $popup.find('.eqs-rp-val').text(latestRP);

      const filtersReady = !!state.type && !!state.quality;
      const keyword = state.keyword.trim().toLowerCase();
      const filtered = filtersReady
        ? allItems.filter(item => {
          if (item.\u7C7B\u578B !== state.type) return false;
          if (item.\u54C1\u8D28 !== state.quality) return false;
          if (!keyword) return true;
          const haystack = [
            item.\u540D\u79F0,
            item.\u7C7B\u578B,
            translateStatusBarRuntimeText(item.\u7C7B\u578B),
            item.\u90E8\u4F4D,
            translateStatusBarRuntimeText(item.\u90E8\u4F4D),
            item.\u54C1\u8D28,
            translateStatusBarRuntimeText(item.\u54C1\u8D28),
            ...(item.\u6807\u7B7E || []),
            ...(item.\u6807\u7B7E || []).map(tag => translateStatusBarRuntimeText(tag))
          ].join(' ').toLowerCase();
          return haystack.includes(keyword);
        })
        : [];

      $popup.find('.eqs-filter-hint').text(
        filtersReady
          ? `Hiển thị ${filtered.length} / ${allItems.length} trang bị`
          : 'Hãy chọn “Loại” và “Độ hiếm” trước'
      );
      const $list = $popup.find('.eqs-list');
      if (!filtersReady) {
        $list.html('<div class="eqs-empty"><i class="ri-filter-3-line"></i> Chọn loại và độ hiếm trước, rồi xem trang bị</div>');
        return;
      }
      if (!filtered.length) {
        $list.html('<div class="eqs-empty"><i class="ri-search-line"></i> Không có trang bị nào trong bộ lọc hiện tại</div>');
        return;
      }

      if (state.expandedId && !filtered.some(item => String(item.id) === state.expandedId)) {
        state.expandedId = '';
      }

      const expandedIndex = state.expandedId
        ? filtered.findIndex(item => String(item.id) === state.expandedId)
        : -1;
      const expandedPeerIndex = expandedIndex >= 0
        ? (expandedIndex % 2 === 0 ? expandedIndex + 1 : expandedIndex - 1)
        : -1;

      const cardsHtml = filtered.map((item, itemIndex) => {
        const itemId = String(item.id);
        const isExpanded = state.expandedId === itemId;
        const isPeerHidden = expandedIndex >= 0 && itemIndex === expandedPeerIndex && !isExpanded;
        const cost = Math.max(0, parseInt(item.\u552E\u4EF7RP, 10) || 0);
        const affordable = latestRP >= cost;
        const bonusText = formatEquipShopBonusesText(item.\u5C5E\u6027\u52A0\u6210);
        const qualityStyle = getEquipShopQualityStyle(item.\u54C1\u8D28);
        const effectText = getEquipShopItemEffect(item);
        const descText = String(item.\u63CF\u8FF0 || '').trim();
        const tagHtml = Array.isArray(item.\u6807\u7B7E) && item.\u6807\u7B7E.length
          ? `<div class="eqs-detail-row">
              <span class="label">Nhãn</span>
              <span class="value eqs-detail-tags">${item.\u6807\u7B7E.map(tag => `<span class="eqs-mini-tag">${escapeFusionText(translateStatusBarRuntimeText(tag === '\u91CE\u72D7\u5361\u7EC4' ? 'Sổ Bài Định Mệnh' : tag))}</span>`).join('')}</span>
            </div>`
          : '';
        const detailHtml = isExpanded
          ? `
            <div class="eqs-card-detail" style="border-top:2px solid ${qualityStyle.borderColor};" data-eqs-detail="1">
              <div class="eqs-detail-row">
                <span class="label">Thuộc tính</span>
                <span class="value">${escapeFusionText(bonusText)}</span>
              </div>
              ${tagHtml}
              <div class="eqs-detail-main">
                <div class="eqs-detail-block effect">
                  <div class="eqs-detail-block-title">Hiệu ứng</div>
                  <div class="eqs-detail-block-text">${effectText ? formatFusionText(translateStatusBarRuntimeText(effectText)) : 'Không'}</div>
                </div>
                <div class="eqs-detail-block desc">
                  <div class="eqs-detail-block-title">Mô tả</div>
                  <div class="eqs-detail-block-text">${descText ? formatFusionText(translateStatusBarRuntimeText(descText)) : 'Không'}</div>
                </div>
              </div>
            </div>
          `
          : '';
        return `
          <div class="eqs-card ${affordable ? '' : 'shop-poor'} ${isExpanded ? 'expanded expanded-row' : ''} ${isPeerHidden ? 'hidden-row-peer' : ''}" data-eqs-item-id="${escapeFusionText(itemId)}" style="border-left:3px solid ${qualityStyle.borderColor};">
            <div class="eqs-card-top">
              <div class="eqs-card-main">
                <div class="eqs-card-name" style="${qualityStyle.nameStyle}">${escapeFusionText(translateStatusBarRuntimeText(item.\u540D\u79F0))}</div>
                <div class="eqs-meta">
                  <span>${escapeFusionText(translateStatusBarRuntimeText(item.\u90E8\u4F4D))}</span>
                  <span>${escapeFusionText(translateStatusBarRuntimeText(item.\u7C7B\u578B))}</span>
                  <span style="${qualityStyle.badgeStyle}">${escapeFusionText(translateStatusBarRuntimeText(item.\u54C1\u8D28))}</span>
                </div>
              </div>
              <div class="eqs-card-side">
                <div class="eqs-card-price">${cost} RP</div>
                <button type="button" class="eqs-buy-btn ${affordable ? '' : 'disabled'}" data-eqs-item-id="${escapeFusionText(itemId)}" ${affordable ? '' : 'disabled'}>
                  <i class="${affordable ? 'ri-add-line' : 'ri-error-warning-line'}"></i> ${affordable ? 'Mua' : 'Không đủ RP'}
                </button>
                <i class="ri-arrow-down-s-line eqs-expand-icon ${isExpanded ? 'expanded' : ''}"></i>
              </div>
            </div>
            ${detailHtml}
          </div>
        `;
      }).join('');

      $list.html(cardsHtml);
    };

    renderEquipShopList();

    $popup.off('input.eqs-search').on('input.eqs-search', '.eqs-search-input', function () {
      state.keyword = String($(this).val() || '');
      renderEquipShopList();
    });

    $popup.off('click.eqs-chip').on('click.eqs-chip', '.eqs-chip', function (e) {
      e.stopPropagation();
      const kind = String($(this).attr('data-filter-kind') || '');
      const value = String($(this).attr('data-filter-val') || '');
      if (!kind) return;
      if (kind === 'type') state.type = state.type === value ? '' : value;
      if (kind === 'quality') state.quality = state.quality === value ? '' : value;
      $popup.find(`.eqs-chip[data-filter-kind="${kind}"]`).removeClass('active');
      if ((kind === 'type' && state.type) || (kind === 'quality' && state.quality)) $(this).addClass('active');
      state.expandedId = '';
      renderEquipShopList();
    });

    $popup.off('click.eqs-expand').on('click.eqs-expand', '.eqs-card', function (e) {
      if ($(e.target).closest('.eqs-buy-btn').length) return;
      e.stopPropagation();
      const itemId = String($(this).attr('data-eqs-item-id') || '');
      if (!itemId) return;
      state.expandedId = state.expandedId === itemId ? '' : itemId;
      renderEquipShopList();
    });

    $popup.off('click.eqs-buy').on('click.eqs-buy', '.eqs-buy-btn', function (e) {
      e.stopPropagation();
      const itemId = String($(this).attr('data-eqs-item-id') || '');
      const item = itemMap.get(itemId);
      if (!item) return;

      const cost = Math.max(0, parseInt(item.\u552E\u4EF7RP, 10) || 0);
      const nowRP = parseInt(fetchLatestMvuData()?.\u4EBA\u7269?.RP, 10) || 0;
      if (nowRP < cost) {
        showToast('error', 'Không đủ RP');
        renderEquipShopList();
        return;
      }

      const costMsg = cost > 0
        ? `Tốn <b style="color:var(--ts-danger,#c0392b)">${cost} RP</b>`
        : 'Nhận miễn phí';

      showShopConfirm(`${costMsg} để mua「<b>${escapeFusionText(translateStatusBarRuntimeText(item.\u540D\u79F0))}</b>」?<br><span style="color:#636e72;font-size:0.78rem;">Sau khi mua, vật phẩm sẽ vào hòm trang bị và không tự động mặc.</span>`, async () => {
        const latestData = fetchLatestMvuData();
        if (isHardcoreMode(latestData)) return;
        const latest\u4EBA\u7269 = latestData?.\u4EBA\u7269 || {};
        const latestRP = parseInt(latest\u4EBA\u7269.RP, 10) || 0;
        if (latestRP < cost) {
          showToast('error', 'Không đủ RP');
          renderEquipShopList();
          return;
        }

        const hasEquipList = latest\u4EBA\u7269.\u88C5\u5907\u5217\u8868 && typeof latest\u4EBA\u7269.\u88C5\u5907\u5217\u8868 === 'object' && !Array.isArray(latest\u4EBA\u7269.\u88C5\u5907\u5217\u8868);
        const \u88C5\u5907\u5217\u8868 = hasEquipList ? latest\u4EBA\u7269.\u88C5\u5907\u5217\u8868 : {};
        const newKey = buildEquipShopPurchaseKey(\u88C5\u5907\u5217\u8868, item);
        const purchasedEquip = buildEquipShopPurchaseRecord(item);
        const patches = [{ op: 'add', path: '/\u4EBA\u7269/RP', value: latestRP - cost }];
        if (!hasEquipList) patches.push({ op: 'add', path: '/\u4EBA\u7269/\u88C5\u5907\u5217\u8868', value: {} });
        patches.push({ op: 'add', path: `/\u4EBA\u7269/\u88C5\u5907\u5217\u8868/${encodeJsonPointerToken(newKey)}`, value: purchasedEquip });
        const success = await applyMvuPatches(patches);
        if (!success) return;

        showToast('success', `Đã mua「${translateStatusBarRuntimeText(item.\u540D\u79F0)}」, đã đưa vào hòm trang bị`);
        $(`#${SCRIPT_ID}-popup`).remove();
        setTimeout(() => {
          refreshStatusBar();
          showEquipmentShopPopup();
        }, 100);
      });
    });
  };

  // Nguồn dữ liệu: bản v6.1 (4 nhóm: positive / life_skill / double-edged / special).
  const TRAIT_SHOP_DATA = [
    // ===== Đặc chất tích cực =====
    { name: 'Kỵ Sĩ Không Chém Kẻ Vô Danh', legacyName: '\u9A91\u58EB\u4E0D\u65A9\u65E0\u540D\u4E4B\u5F92', cost: 10, category: 'positive', icon: 'ri-sword-line', desc: 'Bạn cho phép kẻ địch để lại danh tính trước khi đao kiếm chạm nhau, và đòi hỏi mọi địch ý phải quang minh chính đại.', effect: '1 lần mỗi lần nghỉ dài, trước trận chiến mời một kẻ địch có thể giao tiếp trò chuyện. Cho đến hết lượt kế tiếp của bạn, cả hai phe không được tấn công. Nếu mục tiêu không nói thật tên họ và mục đích đến, kiểm định công kích của mục tiêu nhắm vào bạn suốt trận này -5.' },
    { name: 'Đứng Ra Che Chắn', legacyName: '\u633A\u8EAB\u800C\u51FA', cost: 15, category: 'positive', icon: 'ri-shield-cross-line', desc: 'Trước khi đồng đội ngã xuống, bạn luôn bước ra đứng trước sát thương một bước.', effect: '1 lần mỗi trận, khi đồng đội trong tầm di chuyển sắp bị sát thương đưa về 0 sinh lực, bạn có thể tiêu hao phản ứng di chuyển tới bên cạnh và gánh chịu thay. Di chuyển không kích hoạt đòn tấn công cơ hội, sát thương kết toán theo giảm sát thương của bạn; bạn mất bao nhiêu phần trăm sinh lực tối đa sẽ nhận bấy nhiêu phần trăm cộng thêm sát thương cuối trong 1 vòng.' },
    { name: 'Hóa Giải Mũi Nhọn', legacyName: '\u5378\u950B', cost: 20, category: 'positive', icon: 'ri-sword-line', desc: 'Bạn không cần đỡ trọn đòn đánh, chỉ cần làm mũi nhọn lệch khỏi quỹ đạo chí mạng nhất.', effect: '1 lần mỗi vòng, khi bị tấn công cận chiến trúng đích, có thể tiêu hao phản ứng làm kiểm định đỡ đòn. Kiểm định đỡ đòn = D20 + điều chỉnh thuộc tính chính + cộng độ thuần thục (không hưởng cộng kiểm định công kích), DC bằng kết quả kiểm định công kích lần này của địch. Thành công giảm nửa sát thương; cao hơn DC từ 5 trở lên sát thương về 0.' },
    { name: 'Bất Động Như Sơn', legacyName: '\u4E0D\u52A8\u5982\u5C71', cost: 12, category: 'positive', icon: 'ri-anchor-line', desc: 'Chỉ cần chỗ đứng không hề lung lay, bạn sẽ vững như núi cao khó lòng lay chuyển.', effect: 'Cuối lượt, nếu cả lượt này bạn không thay đổi vị trí bằng bất kỳ cách nào, thì đến hết lượt kế tiếp sát thương gánh chịu -20%, miễn nhiễm đẩy lùi và ngã xuống; hễ vị trí thay đổi, hiệu ứng lập tức mất.' },
    { name: 'Che Chở Yếu Hại', legacyName: '\u62A4\u4F4F\u8981\u5BB3', cost: 10, category: 'positive', icon: 'ri-shield-check-line', desc: 'Khi đòn chí mạng ập tới, bạn luôn tránh được đúng chỗ trí mạng nhất.', effect: '1 lần mỗi trận, khi chịu đòn chí mạng, hạ nó thành trúng thường và lập tức lùi xa kẻ tấn công 1 nấc khoảng cách, không kích hoạt đòn tấn công cơ hội.' },
    { name: 'Tiên Thủ Tất Sát', legacyName: '\u5148\u624B\u5FC5\u6740', cost: 15, category: 'positive', icon: 'ri-flashlight-line', desc: 'Khi trận chiến mở màn bạn luôn giành trước tiên cơ.', effect: 'Thứ tự hành động vòng đầu tiên của trận chiến +5, sát thương cuối đòn đánh đầu tiên +30%.' },
    { name: 'Song Cực Vũ Trang', legacyName: '\u53CC\u6781\u6B66\u88C5', cost: 50, category: 'positive', icon: 'ri-shield-keyhole-line', desc: 'Bạn làm chủ đỉnh cao cân bằng vũ trang, tay không thuận nay cũng có thể vững nâng khiên cứng hay vung sát khí.', effect: 'Nhận một ô tay phụ cho phép trang bị khiên (loại trang bị Khiên) hoặc vũ khí thứ hai. Nếu là vũ khí, xúc xắc sát thương giảm 2 bậc rồi gộp tính.' },
    { name: 'Kẻ Thu Hoạch', legacyName: '\u6536\u5272\u8005', cost: 20, category: 'positive', icon: 'ri-scythe-line', desc: 'Con mồi hấp hối sẽ sáng rực lên trong mắt bạn.', effect: 'Tổng sát thương bạn gây lên kẻ địch dưới 25% máu tăng 25%. 1 lần mỗi trận, sau khi tự tay hạ gục một kẻ địch, lượt sau bạn nhận thêm 1 lần tấn công.' },
    { name: 'Bối Thủy', legacyName: '\u80CC\u6C34', cost: 20, category: 'positive', icon: 'ri-sword-line', desc: 'Càng vào tuyệt cảnh, đường đao của bạn càng vững.', effect: 'Khi đồng đội có mặt từ đầu trận ngã xuống, bước vào [Bối Thủy]: mỗi 1 đồng đội ngã xuống tăng kiểm định công kích +3 (tối đa +9), giảm sát thương gánh chịu -10% (tối đa -30%), tăng sát thương gây ra +10% (tối đa +30%). Biến mất khi viện quân tới hoặc đồng đội đứng dậy.' },
    { name: 'Thấu Thị Điểm Yếu', legacyName: '\u5F31\u70B9\u6D1E\u5BDF', cost: 15, category: 'positive', icon: 'ri-focus-3-line', desc: 'Chỉ cần liếc mắt đã biết thứ trước mặt phải đâm vào đâu.', effect: 'Trong chiến đấu có thể dùng 1 hành động làm kiểm định Thấu thị lên 1 kẻ địch (DC = 10 + (Cấp mục tiêu − Cấp bạn), thấp nhất 5, cao nhất 25); thành công lập tức biết kháng tính, điểm yếu và kỹ năng nguy hiểm của nó, đồng thời suốt trận này kiểm định công kích của bạn lên mục tiêu +2, tổng sát thương +15%; mỗi mục tiêu chỉ được thử 1 lần mỗi trận.' },
    { name: 'Thợ Săn Truy Lùng', legacyName: '\u8FFD\u730E\u8005', cost: 8, category: 'positive', icon: 'ri-footprint-line', desc: 'Một khi đã nhắm trúng, dù chân trời góc bể bạn cũng lần ra thứ mình cần.', effect: 'Kiểm định truy tung có lợi thế và biết thêm thông tin mục tiêu (chủng loại, số lượng, thời gian đi qua); mỗi ngày có thể dò ra một ủy thác ẩn hoặc lệnh truy nã thù lao cao và độ khó lớn hơn. Ngoài ra ban đêm/trong tối ẩn thân có lợi thế, thị lực bóng tối gấp đôi.' },
    { name: 'Mèo Chín Mạng', legacyName: '\u4E5D\u547D\u602A\u732B', cost: 8, category: 'positive', icon: 'ri-ghost-2-line', desc: 'Bạn trơn trượt như loài mèo, cảnh càng chết người lại càng may mắn thoát thân.', effect: 'Kiểm định né tránh, thoát thân, chạy trốn và thoát khỏi khóa chặt/trói buộc có lợi thế; kiểm định miễn trừ hiệu ứng tức tử có lợi thế; khi một lần chịu sát thương vượt 80% sinh lực tối đa, lần sát thương đó tối đa chỉ trừ 80% sinh lực tối đa của bạn.' },
    { name: 'Bản Năng Tháo Dỡ', legacyName: '\u62C6\u89E3\u672C\u80FD', cost: 5, category: 'positive', icon: 'ri-scissors-cut-line', desc: 'Phản ứng đầu tiên của bạn khi thấy bất kỳ thứ gì là: cái này tháo ra được.', effect: 'Khi phân giải ma vật hoặc tháo dỡ trang bị, mỗi lần kết toán chiến lợi phẩm nhận thêm một phần nguyên liệu cơ bản; khi kiểm định chiến lợi phẩm lớn hơn 80, bạn luôn lục được món bất ngờ trong đống phế liệu — đổi thành nhận một linh kiện độ hiếm cao hơn.' },
    { name: 'Thổ Địa', legacyName: '\u5730\u5934\u86C7', cost: 8, category: 'positive', icon: 'ri-group-line', desc: 'Tam giáo cửu lưu nào bạn cũng bắt chuyện được, đi tới đâu cũng có người quen nói giúp được một câu.', effect: 'Kiểm định dò hỏi tin tức/tình báo có lợi thế; khi bỏ thời gian dò la ở khu dân cư, có thể thông qua kiểm định để biết tin đồn hoặc manh mối liên quan mục tiêu hiện tại. Bạn có quen biết khắp nơi, có thể liên hệ nhân mạch địa phương đổi lấy hỗ trợ phi chiến đấu (dẫn đường, ẩn náu, tiêu thụ đồ, nói giúp), thành bại và cái giá tùy kiểm định giao tiếp tại chỗ.' },
    { name: 'Quý Tộc Bẩm Sinh', legacyName: '\u5929\u751F\u8D35\u80C4', cost: 10, category: 'positive', icon: 'ri-vip-crown-line', desc: 'Cử chỉ lời nói của bạn toát lên khí chất cao quý.', effect: 'Kiểm định Mị lực khi giao thiệp quý tộc/quan viên +3, có thể vào một số nơi dành riêng cho quý tộc. Bạn dễ tăng danh vọng hơn trong mạng lưới quan hệ của quý tộc/quan viên ban đầu có thiện cảm.' },
    { name: 'Cỏ Ba Lá May Mắn', legacyName: '\u5E78\u8FD0\u4E09\u53F6\u8349', cost: 10, category: 'positive', icon: 'ri-leaf-line', desc: 'Vận rủi luôn sượt qua vai bạn vào khoảnh khắc cuối cùng.', effect: 'Khi thực hiện kiểm định D20, nếu xúc xắc tự nhiên từ 6 trở xuống thì kết quả cuối cùng +3; xúc xắc 1 tự nhiên vẫn đại thất bại. Hiệu ứng này không thay đổi số mặt xúc xắc tự nhiên và không đổi ngưỡng đại thành công/đại thất bại.' },
    { name: 'Lời Đường Mật', legacyName: '\u751C\u8A00\u871C\u8BED', cost: 7, category: 'positive', icon: 'ri-chat-smile-2-line', desc: 'Bạn rất giỏi nắm lấy cơ hội chữa cháy cuối cùng trước khi lời nói dối lộ tẩy.', effect: '1 lần mỗi nghỉ ngắn, sau khi kiểm định Lừa gạt thất bại có thể gieo lại 1 lần và bắt buộc lấy kết quả mới; nếu gieo lại vẫn thất bại, mục tiêu lập tức nhận ra bạn nói dối và thái độ giảm một bậc.' },
    { name: 'Bác Văn Cường Thức', legacyName: '\u535A\u95FB\u5F3A\u8BC6', cost: 9, category: 'positive', icon: 'ri-book-open-line', desc: 'Trong đầu bạn chứa đầy đủ loại tạp học và cổ sử.', effect: 'Mọi kiểm định tri thức +2, nhận thêm thông tin khi giám định vật phẩm/sinh vật, và thu thêm manh mối lịch sử trong di tích, phế tích.' },
    { name: 'Mắt Giám Bảo', legacyName: '\u9274\u5B9D\u773C', cost: 7, category: 'positive', icon: 'ri-search-eye-line', desc: 'Bạn có khứu giác bẩm sinh với bảo vật.', effect: 'Kiểm định giám định phẩm chất trang bị/đạo cụ có lợi thế, dễ nhận ra hàng giả và phát hiện thuộc tính ẩn.' },
    { name: 'Rồng Trong Biển Người', legacyName: '\u4EBA\u4E2D\u4E4B\u9F99', cost: 8, category: 'positive', icon: 'ri-brain-line', desc: 'Sau mỗi lần ân ái, bạn sẽ bước vào khoảng thời gian hiền giả ngắn ngủi.', effect: 'Sau khi hoàn thành hành vi ân ái nhận trạng thái [Thời Gian Hiền Giả] trong 1 giờ; suốt thời gian này kiểm định thuộc tính Trí lực và Cảm nhận +3. Không trực tiếp tăng điểm số Trí lực/Cảm nhận và không đổi DC miễn trừ hay chỉ số phái sinh khác.' },
    { name: 'Khách Từ Dị Giới', legacyName: '\u5F02\u754C\u6765\u5BA2', cost: 10, category: 'positive', icon: 'ri-global-line', desc: 'Bạn đến từ một thế giới khác.', effect: 'Kiểm định thường thức thế giới này chịu bất lợi, nhưng sở hữu [Tri Thức Dị Giới]: có thể thử dùng kiểm định Trí lực giải quyết vấn đề vô phương ở thế giới này. Mở đầu tặng thêm một món di vật dị giới.' },
    // ===== Kỹ năng sinh hoạt =====
    { name: 'Quản Gia Doanh Trại', legacyName: '\u8425\u5730\u7BA1\u5BB6', cost: 20, category: 'life_skill', icon: 'ri-home-heart-line', desc: 'Bạn có thể biến một đêm nơi hoang dã thành buổi nghỉ dưỡng, tụ họp, tiếp tế hoặc một trận tập kích đêm có chuẩn bị.', effect: 'Khi tiêu hao vật tư dựng trại qua đêm ngoài hoang dã, tốn một đêm và gieo 2 lần D20 để kết toán từng hiệu ứng (hai kết quả không được cùng một nấc; nếu trùng, lần hai tự trượt sang nấc kế tiếp). 1–5: Chạm trán một nhóm kẻ địch tinh nhuệ ngẫu nhiên; trừ mặt 1 tự nhiên, kẻ địch không thể hành động vòng đầu, ra 1 tự nhiên địch hành động bình thường và chắc chắn tiên công; thắng nhận gấp đôi chiến lợi phẩm. 6–10: Mỗi người xóa toàn bộ trạng thái bất lợi nhẹ, và kiểm định D20 kế tiếp +3. 11–15: Độ thiện cảm của toàn bộ đồng đội với bạn +30; sau kết toán, với đồng đội thiện cảm ≥750, bạn có lợi thế Mị lực khi thuyết phục họ tham gia hoạt động bạn chủ trì, bị từ chối cũng không để lại ảnh hưởng xấu (kể cả tiệc thân mật!). 16–20: Mỗi người được làm 1 lần kiểm định chiến lợi phẩm thông qua khai đào, thu thập hoặc thám hiểm.' },
    { name: 'Đầu Bếp Tài Ba', legacyName: '\u5927\u53A8', cost: 8, category: 'life_skill', icon: 'ri-restaurant-2-line', desc: 'Bạn là chuyên gia nấu nướng thực thụ, có thể biến nguyên liệu bình thường nhất thành sơn hào hải vị.', effect: 'Kiểm định nấu ăn +4, món ăn làm ra chắc chắn kèm một tăng ích món ăn (lấy từ bảng tăng ích món ăn). Dùng nguyên liệu từ Hiếm trở lên có thể chế tạo món ăn cùng phẩm chất, nguyên liệu Thường tối đa tạo Tinh xảo trở xuống. Mỗi nhân vật cùng lúc chỉ giữ tối đa 1 tăng ích món ăn.' },
    { name: 'Bậc Thầy Ủ Rượu', legacyName: '\u917F\u9152\u5E08', cost: 8, category: 'life_skill', icon: 'ri-goblet-line', desc: 'Bạn có thể ủ đặc tính của đủ loại nguyên liệu vào trong rượu, khiến mỗi vò rượu đều có công dụng riêng.', effect: 'Kiểm định ủ rượu +4, dùng nguyên liệu khác nhau ủ rượu phẩm chất tương ứng. Mỗi mẻ rượu tùy nguyên liệu và mục đích mà nhận một hiệu ứng chủ đề, chi tiết hiệu ứng và tác dụng phụ quyết định bởi phẩm chất và kiểm định. Rượu có thể dùng để hồi phục, cường hóa, đãi tiệc, giao dịch, dụ dỗ, làm say hoặc làm nguyên liệu đặc biệt.' },
    { name: 'Bậc Thầy Rèn Đúc', legacyName: '\u953B\u9020\u5927\u5E08', cost: 20, category: 'life_skill', icon: 'ri-hammer-line', desc: 'Bạn tinh thông rèn đúc và chế tác, là đại sư công tượng được công nhận.', effect: 'Kiểm định rèn đúc/chế tác +4, khi rèn đúc bỏ qua mức phạt DC do thiếu bản vẽ.' },
    { name: 'Diệu Thủ Hồi Xuân', legacyName: '\u5999\u624B\u56DE\u6625', cost: 10, category: 'life_skill', icon: 'ri-heart-pulse-line', desc: 'Bạn sở hữu y thuật cấp chuyên gia, có thể cứu sống người ngay giữa chiến trường.', effect: 'Kiểm định y tế +4, khi dùng vật phẩm trị liệu lượng hồi phục +50%; chữa trị thương bệnh đặc biệt và nguyền rủa cần nguyên liệu tương ứng, thời gian dài và kiểm định độ khó cao.' },
    { name: 'Tông Sư Giả Kim', legacyName: '\u70BC\u91D1\u5B97\u5E08', cost: 20, category: 'life_skill', icon: 'ri-flask-line', desc: 'Bạn là chuyên gia hàng đầu lĩnh vực giả kim, tinh thông chuyển hóa dược phẩm và vật liệu.', effect: 'Kiểm định giả kim +4, dùng nguyên liệu giả kim từ Xuất sắc trở lên có thể thử pha chế thuốc cùng phẩm chất, dưới Hiếm tối đa tạo thuốc Tinh xảo. Tác dụng phụ giảm một nửa.' },
    { name: 'Thi Sĩ Du Ca', legacyName: '\u541F\u6E38\u8BD7\u4EBA', cost: 7, category: 'life_skill', icon: 'ri-music-line', desc: 'Tiếng đàn và giọng hát của bạn đã đạt tới đỉnh cao, có thể lay động trái tim lạnh giá nhất.', effect: 'Kiểm định biểu diễn +4; vài lần mỗi nghỉ ngắn, biểu diễn có thể chọn một: +3 cho một lần kiểm định, cấp sinh lực tạm thời cho đồng đội, hoặc giải trừ một hiệu ứng sợ hãi. Biểu diễn ở quán rượu có thể thu thù lao và tình báo.' },
    { name: 'Bậc Thầy Thuần Thú', legacyName: '\u9A6F\u517D\u5E08', cost: 8, category: 'life_skill', icon: 'ri-bear-smile-line', desc: 'Bạn là chuyên gia thuần hóa và huấn luyện dã thú, có sự ăn ý tự nhiên với động vật.', effect: 'Kiểm định thuần thú +4, có thể thử thuần phục ma vật hoang dã. Cùng lúc sở hữu tối đa 1 đồng đội chiến đấu là thú, cấp không vượt quá bạn, cần duy trì độ trung thành, chết thì phải mất thời gian dài mới thuần lại được, chiếm 1 ô đồng đội.' },
    { name: 'Chiêm Tinh Sư', legacyName: '\u661F\u8C61\u5E08', cost: 7, category: 'life_skill', icon: 'ri-compass-3-line', desc: 'Bạn đọc hiểu những lối đi ẩn khuất do tinh tú chỉ dẫn, nhìn thấy con đường người khác không thấy.', effect: 'Kiểm định chiêm tinh +4; khi ngắm sao ban đêm có thể thử giải mã một [Con Đường Tinh Tú] — đường tắt bí mật tới đích hiện tại, lối vòng tránh hiểm nguy hoặc lối vào một vùng đất chưa ai hay biết. Mỗi đêm giải mã một lần, thành công hay không và dẫn tới đâu tùy kết quả kiểm định.' },
    { name: 'Kỳ Tài Thương Buôn', legacyName: '\u5546\u8D3E\u5947\u624D', cost: 10, category: 'life_skill', icon: 'ri-money-cny-box-line', desc: 'Bạn sinh ra đã có đầu óc kinh doanh, khứu giác cực nhạy với thị trường và lợi nhuận.', effect: 'Kiểm định giao dịch +4, giá mua tiêu dùng bình thường -15%, giá bán chiến lợi phẩm +15%, có thể định giá thực của vật phẩm. Không thể mua rẻ bán đắt ăn chênh lệch cùng một món trên cùng một chợ.' },
    { name: 'Đôi Tay Khéo Léo', legacyName: '\u5DE7\u624B', cost: 8, category: 'life_skill', icon: 'ri-hand-heart-line', desc: 'Đôi tay bạn cực kỳ khéo léo, tinh thông mở khóa, tháo lắp, gỡ bẫy và cơ quan phức tạp.', effect: 'Kiểm định khéo tay +4; có thể thử tháo cơ quan phức tạp mà không kích hoạt, và xử lý được cơ quan phi ma pháp cấp chuyên gia. Khi kiểm định mở khóa hoặc gỡ bẫy thất bại thường sẽ không hỏng dụng cụ, gãy ổ khóa hay kích bẫy ngay, chỉ đại thất bại mới chịu hậu quả đó. Kiểm định móc túi có lợi thế.' },
    // ===== Dao hai lưỡi =====
    { name: 'Con Bạc Bẩm Sinh', legacyName: '\u5929\u751F\u8D4C\u5F92', cost: 5, category: 'double-edged', icon: 'ri-dice-fill', desc: 'Ván cược của bạn chưa bao giờ kết thúc nhạt nhòa.', effect: 'Khi kiểm định cờ bạc hoặc thuần may rủi, xúc xắc tự nhiên 1–5 tính đại thất bại, 15–20 tính đại thành công.' },
    { name: 'Nhiệt Huyết Ba Phút', legacyName: '\u4E09\u5206\u949F\u70ED\u5EA6', cost: 15, category: 'double-edged', icon: 'ri-timer-flash-line', desc: 'Nhiệt huyết của bạn bùng lên dữ dội nhưng rút đi cũng sạch trơn.', effect: '1 lần mỗi nghỉ ngắn, tuyên bố công khai sẽ hoàn thành một hành động cụ thể lên mục tiêu rõ ràng trong vòng 3 vòng. Suốt 3 vòng đó, kiểm định thuộc tính và kiểm định công kích liên quan +5; sau đó cho tới hết cảnh, bạn không thể thực hiện cam kết đó nữa (ví dụ: tuyên chiến/đánh bại một người thì 3 vòng đầu kiểm định công kích người đó +5, hết hạn không thể tấn công họ bằng bất kỳ cách nào nữa).' },
    { name: 'Vạn Mắt Đổ Dồn', legacyName: '\u4F17\u76EE\u777D\u777D', cost: 10, category: 'double-edged', icon: 'ri-focus-3-line', desc: 'Bạn có thể khiến chiến trường hỗn loạn tạm thời chỉ còn lại hai đối thủ nhìn thẳng vào nhau.', effect: '1 lần mỗi trận, công khai thách đấu một kẻ địch có thể hiểu bạn, hai bên đối kháng Mị lực hoặc Cảm nhận (chọn chỉ số cao hơn). Thành công thì khi cả hai đánh lẫn nhau kiểm định công kích +3 đến khi một bên ngã xuống; nếu tấn công người thứ ba, kiểm định công kích lần đó -3 và hiệu ứng lập tức chấm dứt.' },
    { name: 'Cuồng Chiến Tắm Máu', legacyName: '\u6D74\u8840\u72C2\u6218', cost: 15, category: 'double-edged', icon: 'ri-knife-blood-line', desc: 'Máu tươi và thương tích đẩy bạn vào trạng thái cuồng chiến buông bỏ phòng thủ.', effect: '1 lần mỗi trận, khi HP dưới 50% hoặc sau lần hạ địch đầu tiên trong trận, có thể dùng hành động phụ bước vào [Cuồng Chiến Tắm Máu] trong 3 vòng: sát thương vật lý cuối +20%, kiểm định công kích +1, không thể dùng vật phẩm tiêu hao, thi pháp hay kỹ năng phòng ngự; nếu HP dưới 25%, tăng thành sát thương vật lý cuối +30%, kiểm định công kích +2. Sau khi kết thúc nhận 1 tầng [Kiệt sức], mọi kiểm định thuộc tính -5.' },
    { name: 'Đứa Con Vận Mệnh', legacyName: '\u547D\u8FD0\u4E4B\u5B50', cost: 5, category: 'double-edged', icon: 'ri-star-line', desc: 'Vận mệnh dường như đặc biệt để mắt tới bạn.', effect: '1 lần mỗi nghỉ dài, có thể gieo lại bất kỳ kiểm định d20 nào và nhận kết quả mới; sau khi dùng, kiểm định d20 kế tiếp của bạn tự động chịu bất lợi.' },
    { name: 'Tử Thần Ưu Ái', legacyName: '\u6B7B\u795E\u7737\u987E', cost: 0, category: 'double-edged', icon: 'ri-skull-2-line', desc: 'Tử Thần say mê bạn; đao kiếm, độc hỏa và quái vật chỉ hết lần này tới lần khác đưa bạn tới trước bạch mã của Ngài — kẻ khác không giết được bạn, hơi thở cuối cùng của bạn chỉ thuộc về vị kỵ sĩ trắng không mặt ấy.', effect: 'Khi sinh lực về 0 không chết hay hấp hối: đổi thành nhận 1 tầng dấu ấn [Nó Đang Chờ Bạn] kéo dài 1 ngày, sau đó hồi đầy sinh lực. Mỗi tầng dấu ấn khiến toàn kiểm định thuộc tính -3, kiểm định công kích -5; dấu ấn có thể cộng dồn, thêm tầng làm mới thời hạn toàn bộ. Mang dấu ấn ngủ vào ban đêm gieo 1D20, dưới 10 sẽ kích hoạt trận chiến đặc biệt [Nó Đã Đến]. Tử Thần là kẻ địch cấp Huyền thoại ngang cấp người chơi, hình dáng kỵ sĩ không mặt cưỡi bạch mã; không thể giao tiếp, đàm phán hay chạy trốn. Chỉ khi bị đưa về 0 sinh lực trong trận chiến với Tử Thần người chơi mới thực sự chết. Đánh thắng Tử Thần sẽ xóa sạch toàn bộ dấu ấn; sau đó làm 1 lần kiểm định chiến lợi phẩm, trên 66 nhận ngẫu nhiên 1 món trong tàn cốt Tử Thần (Mắt, Tim, Hộp sọ, Xương sườn, Ngón tay...), đều là trang bị Truyền thuyết loại đặc biệt.' },
    // ===== Hiếm / Đặc biệt =====
    { name: 'Ký Ức Vết Thương', legacyName: '\u4F24\u53E3\u8BB0\u5FC6', cost: 20, category: 'special', icon: 'ri-drop-line', desc: 'Tổn thương sẽ khắc sơ hở của kẻ địch lên chính cơ thể bạn.', effect: '1 lần mỗi trận, kích hoạt khi kẻ địch lần đầu gây sát thương cho bạn. DM thêm và công khai một điểm yếu kéo dài đến hết trận cho nó, cường độ không quá "chịu thêm +30% sát thương một hệ hoặc một chỗ yếu hại"; kiểm định công kích kế tiếp của bạn lên nó +3.' },
    { name: 'Thợ Đúc Linh Hồn', legacyName: '\u7075\u9B42\u94F8\u5E08', cost: 10, category: 'special', icon: 'ri-hammer-line', desc: 'Bạn có thể bắt giữ tàn hồn cường địch trước lúc tan biến và tạm thời rèn vào trang bị.', effect: '1 lần mỗi nghỉ dài, sau khi tham gia hạ gục một sinh vật không phải vật triệu hồi, có thể phong ấn tàn hồn nó thành [Phôi Hồn] (phẩm chất không cao hơn phẩm chất chiến lợi phẩm sinh vật đó, giữ tối đa 1 phôi cùng lúc). Khi nghỉ dài có thể đúc Phôi Hồn vào 1 vũ khí hoặc giáp, ban cho nó 1 từ tố tạm thời hợp đặc tính sinh vật đó đến lần nghỉ dài kế tiếp; mỗi trang bị chỉ mang tối đa 1 từ tố hồn đúc, gỡ hoặc thay sẽ làm Phôi Hồn cũ tiêu tan.' },
    { name: 'Người Trong Gương', legacyName: '\u955C\u4E2D\u4EBA', cost: 5, category: 'special', icon: 'ri-ghost-smile-line', desc: 'Bóng bạn trong gương... dường như có suy nghĩ riêng.', effect: 'Bạn có thể đặt câu hỏi với mặt gương, thật giả câu trả lời do một lần kiểm định quyết định (thành công là thật, thất bại là dẫn sai); chỉ khi hỏi dồn nhiều lần trong cùng một ngày mới tích lũy [Lạc Lối], đầy thì kích hoạt mất kiểm soát tinh thần ngắn.' },
    { name: 'Kẻ Hành Mộng', legacyName: '\u68A6\u884C\u8005', cost: 6, category: 'special', icon: 'ri-moon-clear-line', desc: 'Bạn có thể tự do bước đi trong cõi mộng.', effect: 'Tỉnh táo khi ngủ. Có thể thử lẻn vào giấc mơ người khác, cần đối kháng kiểm định với chủ giấc mơ: thành công nhìn thấu một bí mật chôn sâu; thất bại bị chủ giấc mơ phát giác; đại thất bại chịu sát thương tinh thần hoặc mắc kẹt trong mộng cho tới khi được đánh thức.' }
  ];

  const TRAIT_LEGACY_NAME_DISPLAY_MAP = new Map(
    TRAIT_SHOP_DATA.flatMap(t => t.legacyName ? [[String(t.legacyName).trim(), t.name]] : [])
  );
  const getTraitDisplayName = (name) => TRAIT_LEGACY_NAME_DISPLAY_MAP.get(String(name || '').trim()) || name;
  const getTraitAliasNames = (trait) => [trait?.name, trait?.legacyName].filter(Boolean).map(name => String(name).trim());
  const hasOwnedShopTrait = (ownedSet, trait) => getTraitAliasNames(trait).some(name => ownedSet.has(name));
  const findTraitShopItem = (traitName) => {
    const name = String(traitName || '').trim();
    return TRAIT_SHOP_DATA.find(t => getTraitAliasNames(t).includes(name));
  };

  const FREE_TRAIT_NAMES = new Set([
    'Máu bị nguyền',
    'Máu Bị Nguyền Rủa',
    'Ác mộng của cựu binh',
    'Ác Mộng Cựu Binh',
    'Thể chất mắc nợ',
    'Thể Chất Mắc Nợ',
    '\u8BC5\u5492\u4E4B\u8840',
    '\u8001\u5175\u7684\u5669\u68A6',
    '\u6B20\u503A\u4F53\u8D28'
  ]);
  const TRAIT_SLOT_OCCUPYING_TAGS = new Set(['Tích cực', 'Kỹ năng sống', 'Hỗn hợp', '\u6B63\u9762', '\u751F\u6D3B\u6280\u80FD', '\u6DF7\u5408']);

  // \u5224\u65AD\u7279\u8D28\u662F\u5426\u5360\u7528\u69FD\u4F4D
  // "\u6B63\u9762"、"\u751F\u6D3B\u6280\u80FD"、"\u6DF7\u5408"\u5360\u69FD，"\u8D1F\u9762"\u4E0D\u5360
  // FREE_TRAIT_NAMES \u4E2D\u7684\u7279\u8D28\u4F8B\u5916，\u4E0D\u5360\u69FD
  const isSlotOccupying = (name, value) => {
    if (FREE_TRAIT_NAMES.has(name)) return false;
    const tags = getTraitTags(value);
    const primary = getTraitPrimaryTag(tags);
    return TRAIT_SLOT_OCCUPYING_TAGS.has(primary);
  };

  let shopMutationInFlight = false;

  // \u7279\u8D28\u5546\u5E97\u5185\u81EA\u5B9A\u4E49\u786E\u8BA4\u5F39\u7A97
  const showShopConfirm = (msg, onConfirm) => {
    const { $ } = getCore();
    $(`#${SCRIPT_ID}-popup .ts-confirm`).remove();
    const html = `
      <div class="ts-confirm">
        <div class="ts-confirm-box">
          <div class="ts-confirm-msg">${msg}</div>
          <div class="ts-confirm-btns">
            <button class="ts-confirm-no">Hủy</button>
            <button class="ts-confirm-yes">Xác nhận</button>
          </div>
        </div>
      </div>
    `;
    // \u6302\u8F7D\u5230 overlay \u5C42\u800C\u975E .ts-popup，\u907F\u514D\u88AB overflow:hidden \u88C1\u526A
    $(`#${SCRIPT_ID}-popup`).append(html);
    $(`#${SCRIPT_ID}-popup > .ts-confirm`).on('click', function (e) {
      if (e.target === this) $(this).remove();
    });
    $(`#${SCRIPT_ID}-popup .ts-confirm-no`).on('click', function () {
      $(`#${SCRIPT_ID}-popup .ts-confirm`).remove();
    });
    $(`#${SCRIPT_ID}-popup .ts-confirm-yes`).on('click', async function () {
      if (shopMutationInFlight) {
        showToast('info', 'Đang lưu giao dịch trước, vui lòng chờ');
        return;
      }
      shopMutationInFlight = true;
      const $confirm = $(`#${SCRIPT_ID}-popup .ts-confirm`);
      $confirm.find('button').prop('disabled', true);
      try {
        $confirm.remove();
        await onConfirm();
      } catch (error) {
        log.error('Giao dịch cửa hàng thất bại:', error);
        showToast('error', 'Giao dịch thất bại: ' + (error?.message || 'Lỗi không xác định'));
      } finally {
        shopMutationInFlight = false;
      }
    });
  };

  // ========== AI\u5BA2\u5236\u5316\u7279\u8D28\u751F\u6210\u6838\u5FC3\u51FD\u6570 ==========

  // \u83B7\u53D6\u804A\u5929\u6570\u636E（\u590D\u7528\u5C0F\u624B\u673A\u811A\u672C\u7684\u6A21\u5F0F）
  const getTraitChatData = () => {
    try {
      const targetWindow = window.parent || window;
      if (targetWindow.SillyTavern && targetWindow.SillyTavern.getContext) {
        const ctx = targetWindow.SillyTavern.getContext();
        if (ctx && ctx.chat && ctx.chat.length > 0) {
          return { characterName: ctx.name2 || 'Nhân vật', messages: ctx.chat };
        }
      }
      return null;
    } catch (e) { return null; }
  };

  // \u6784\u5EFA\u7279\u8D28\u751F\u6210\u63D0\u793A\u8BCD
  const buildTraitGeneratePrompt = () => {
    // \u6536\u96C6\u5DF2\u6709\u7279\u8D28\u540D（\u5546\u5E97 + \u73A9\u5BB6\u5DF2\u62E5\u6709）
    const data = fetchLatestMvuData();
    const owned = Object.keys(data?.\u4EBA\u7269?.\u7279\u8D28 || {});
    const shopNames = TRAIT_SHOP_DATA.map(t => t.name);
    const allNames = [...new Set([...owned, ...shopNames])];

    // \u804A\u5929\u8BB0\u5F55
    const chatData = getTraitChatData();
    let chatSection = '';
    if (chatData && chatData.messages.length > 0) {
      const recent = chatData.messages.slice(-25);
      chatSection = '## Lịch sử chat gần đây\n\n';
      recent.forEach(msg => {
        const role = msg.is_user ? 'Người chơi' : chatData.characterName;
        chatSection += `**${role}**: ${msg.mes}\n\n`;
      });
    }

    const existingList = allNames.map(getTraitDisplayName).join(', ');

    const prompt = `${chatSection}

## Đặc chất đã có (không được tạo trùng)
${existingList}

(Phần dưới là chỉ lệnh ưu tiên cao nhất: tạm dừng sinh nội dung cốt truyện, ưu tiên hoàn thành nhiệm vụ sinh đặc chất. Phải tuân thủ nghiêm ngặt.)

## 📋 Nhiệm vụ sinh đặc chất cá nhân hóa

Ngươi cần dựa trên lịch sử chat gần đây ở phía trên để phân tích khuynh hướng hành động, đặc điểm tính cách, phong cách chiến đấu và mô thức xã giao của nhân vật người chơi, rồi sinh ra các đặc chất riêng được cá nhân hóa cao.

### Bước một: phân tích hành vi nhân vật

Hãy đọc kỹ lịch sử chat và rút ra các đặc điểm hành vi cùng nhãn cá tính nổi bật nhất của nhân vật người chơi. Tập trung vào:
- Mô thức hành vi và thói quen lặp lại nhiều lần
- Khuynh hướng khi đứng trước lựa chọn then chốt
- Phong cách tương tác với NPC
- Sở thích và biểu hiện đặc biệt trong chiến đấu
- Bất kỳ hành vi độc đáo, thú vị, đáng được chuyển hóa thành "đặc chất"

### Bước hai: sinh đặc chất cá nhân hóa

Dựa trên kết quả phân tích, hãy sinh 8 đặc chất riêng. Bắt buộc xuất đúng định dạng JSON dưới đây và bọc bằng tag <custom_traits></custom_traits>:

<custom_traits>
[
    {
        "name": "Tên đặc chất (ngắn, có cá tính)",
        "cost": số,
        "category": "phân loại",
        "icon": "class Remix Icon",
        "desc": "Mô tả một câu (ngôi thứ hai 'ngươi', có hình ảnh)",
        "effect": "Hiệu ứng cơ chế cụ thể (tham khảo phong cách DND, gồm điều kiện kích hoạt và hiệu quả)",
        "reason": "Đặc chất này được sinh dựa trên những hành vi nào trong lịch sử chat"
    }
]
</custom_traits>

### Phân loại đặc chất và định giá

| category | Ý nghĩa | Khoảng cost | Ghi chú |
|---|---|---|---|
| positive | Đặc chất tích cực | 5-15 | Thuần tăng ích, tiêu hao RP |
| life_skill | Kỹ năng sống / sở trường | 7-20 | Kỹ năng phi chiến đấu cấp chuyên gia, tiêu hao RP |
| double-edged | Song nhận kiếm | -3 ~ 5 | Có lợi có hại, cost có thể bằng 0 hoặc âm |
| special | Hiếm / đặc biệt | 0-20 | Cơ chế độc đáo, có thể có cái giá ẩn |

Hiệu ứng càng mạnh thì cost càng cao; nếu có tác dụng phụ rõ ràng thì giảm cost.

### Ví dụ từng phân loại (chỉ tham khảo phong cách và độ sâu hiệu ứng, không sao chép)

**Đặc chất tích cực (positive):**
- Trực giác chiến trường(cost:10) — Ngươi có trực giác nguy hiểm sắc bén như dã thú. Hiệu ứng: trước khi đòn chí tử ập tới, ngươi luôn cảm được một luồng lạnh mảnh; kiểm định Cảm nhận trước đánh lén và bẫy nhận lợi thế.
- Khéo léo tám bề(cost:8) — Ngươi luôn khiến mỗi người đều cảm thấy ngươi là bạn của họ. Hiệu ứng: lần đầu trò chuyện với NPC, độ thiện cảm +50; kiểm định thuyết phục +2.
- Cảm ứng kho báu(cost:6) — Ngươi mơ hồ cảm nhận được kho báu ẩn gần đó. Hiệu ứng: khi thăm dò hầm ngục, ngươi dễ phát hiện phòng ẩn, cửa ngầm và rương bị lãng quên hơn.
- Phô trương thanh thế(cost:12) — Rõ ràng trong tay chỉ toàn bài rác, ngươi vẫn có thể khiến đối thủ tin rằng ngươi đang nắm quân át. Hiệu ứng: khi ở thế bất lợi, kiểm định lừa gạt/uy hiếp nhận [Lợi thế]. Đối thủ có Trí lực càng cao càng dễ tự suy diễn mà mắc bẫy; nhưng nếu kiểm định đại thất bại, ngươi lập tức rơi vào [Hoảng loạn].

**Kỹ năng sống (life_skill):**
- Đại đầu bếp(cost:8) — Ngươi là một chuyên gia ẩm thực thật sự, có thể biến nguyên liệu tầm thường nhất thành mỹ vị. Hiệu ứng: kiểm định nấu nướng +4; món ăn làm ra chắc chắn kèm hiệu ứng tăng cường bổ sung.
- Thi nhân du ca(cost:7) — Diễn tấu và tiếng hát của ngươi đã đạt tới cảnh giới tinh diệu. Hiệu ứng: kiểm định biểu diễn +4; khi diễn tấu, có thể ban [Cổ vũ] cho đồng đội (toàn thuộc tính +1, kéo dài 1 giờ).
- Kỳ tài thương nghiệp(cost:10) — Ngươi sinh ra đã là người làm ăn. Hiệu ứng: kiểm định giao dịch +4; giá mua giảm 15%, giá bán tăng 15%.

**Song nhận kiếm (double-edged):**
- Tiếng gọi hoang dã(cost:3) — Sâu trong nội tâm ngươi ẩn giấu bản năng dã thú. Hiệu ứng: trong chiến đấu, có thể chủ động bước vào [Trạng thái hoang dã], sát thương vật lý tăng mạnh, nhưng không thể dùng kỹ năng và đạo cụ. Sau khi kết thúc sẽ rơi vào [Mệt mỏi].
- Máu bị nguyền(cost:-3) — Máu của ngươi mang sức mạnh nguyền rủa. Hiệu ứng: kẻ địch dính máu ngươi sẽ bị phản phệ, nhưng điều này cũng khiến thuật trị liệu đặc biệt kháng cự ngươi.
- Thể chất mắc nợ(cost:-3) — Ngươi luôn khó hiểu mà mắc đủ loại nợ nhân tình. Hiệu ứng: đi tới đâu cũng có người tìm ngươi "trả một món nhân tình"; nhưng ngược lại, ngươi cũng luôn có thể gặp người nợ ngươi ở nơi không ngờ tới.

**Hiếm / đặc biệt (special):**
- Mỹ thực gia ma vật(cost:10) — Ngươi luôn thử nấu đủ loại ma vật thành món ngon. Hiệu ứng: sau khi hạ sát ma vật, có thể thực hiện kiểm định nấu nướng; thành công sẽ tạo [Món ăn ma vật], ăn vào nhận cộng thuộc tính trong 6 giờ. Nhưng vẫn có khả năng ngộ độc thức ăn và tiêu chảy.
- Kẻ đi trong mộng(cost:6) — Ngươi có thể tự do bước đi trong mộng cảnh. Hiệu ứng: khi ngủ, ý thức vẫn tỉnh táo; đôi khi thậm chí có thể hòa vào giấc mơ của người khác để lấy bí mật. Nhưng ranh giới giữa mộng và thực ngày càng mơ hồ.
- Trái tim hỗn độn(cost:0) — Bản thân sự tồn tại của ngươi là một dạng bất định. Hiệu ứng: mỗi khi chiến đấu bắt đầu, ngẫu nhiên nhận một buff hoặc debuff tạm thời, kéo dài suốt trận chiến.

### Ví dụ bổ sung (chỉ tham khảo phong cách và độ sâu hiệu ứng, không sao chép)

**positive Đặc chất tích cực:**
- Trực giác chiến trường(10RP): Ngươi có trực giác nguy hiểm sắc bén như dã thú. → Trước khi đòn chí tử ập tới, ngươi luôn cảm được một luồng lạnh mảnh; kiểm định Cảm nhận trước đánh lén và bẫy nhận lợi thế.
- Khéo léo tám bề(8RP): Ngươi luôn khiến mỗi người đều cảm thấy ngươi là bạn của họ. → Lần đầu trò chuyện với NPC, độ thiện cảm +50; kiểm định thuyết phục +2.
- Cảm ứng kho báu(6RP): Ngươi mơ hồ cảm nhận được kho báu ẩn gần đó. → Khi thăm dò hầm ngục, ngươi dễ phát hiện phòng ẩn, cửa ngầm và rương báu bị lãng quên hơn.
- Phô trương thanh thế(12RP): Rõ ràng trong tay chỉ toàn bài rác, ngươi vẫn có thể khiến đối thủ tin rằng ngươi đang nắm quân át. → Khi ở thế bất lợi, kiểm định lừa gạt/uy hiếp nhận [Lợi thế]. Đối thủ có Trí lực càng cao càng dễ tự suy diễn mà mắc bẫy; nhưng nếu kiểm định đại thất bại, ngươi lập tức rơi vào [Hoảng loạn].

**life_skill Kỹ năng sống / sở trường:**
- Diệu thủ hồi xuân(10RP): Ngươi có y thuật cấp chuyên gia, có thể cứu tử đỡ thương ngay trên chiến trường. → Kiểm định y tế +4; khi dùng đạo cụ trị liệu, lượng hồi phục tăng gấp đôi; có thể thử chữa thương bệnh và nguyền rủa mà thủ đoạn thường không trị được.
- Kỳ tài thương nghiệp(10RP): Ngươi sinh ra đã là người làm ăn. → Kiểm định giao dịch +4; giá mua giảm 15%, giá bán tăng 15%; có thể đánh giá giá trị thật của vật phẩm.
- Thi nhân du ca(7RP): Diễn tấu và tiếng hát của ngươi đã đạt tới cảnh giới tinh diệu. → Kiểm định biểu diễn +4; khi diễn tấu, có thể ban [Cổ vũ] cho đồng đội (toàn thuộc tính +1, kéo dài 1 giờ).

**double-edged Song nhận kiếm:**
- Đứa con của số mệnh(5RP): Số mệnh dường như đặc biệt chú ý tới ngươi. → Ở thời khắc then chốt, có thể gieo lại một lần; nhưng sau mỗi lần dùng, kiểm định quan trọng tiếp theo tự động chịu bất lợi.
- Ma nhãn(3RP): Đôi mắt ngươi nhìn thấy những thứ người thường không thấy. → Có thể cảm nhận dòng chảy ma lực, ma pháp trận ẩn và linh thể; nhưng càng nhìn nhiều, gánh nặng tinh thần càng nặng.
- Thể chất mắc nợ(-3RP): Ngươi luôn khó hiểu mà mắc đủ loại nợ nhân tình. → Đi tới đâu cũng có người tìm ngươi "trả một món nhân tình"; nhưng ngược lại, ngươi cũng luôn có thể gặp người nợ ngươi ở nơi không ngờ tới.

**special Hiếm / đặc biệt:**
- Kẻ đi trong mộng(6RP): Ngươi có thể tự do bước đi trong mộng cảnh. → Khi ngủ, ý thức vẫn tỉnh táo; đôi khi thậm chí có thể hòa vào giấc mơ của người khác. Nếu không bị phát hiện, ngươi có thể biết bí mật chôn sâu trong mộng của họ. Nhưng ranh giới giữa mộng và thực đối với ngươi ngày càng mơ hồ.
- Trái tim hỗn độn(0RP): Bản thân sự tồn tại của ngươi là một dạng bất định. → Mỗi khi chiến đấu bắt đầu, ngẫu nhiên nhận một buff hoặc debuff tạm thời, kéo dài suốt trận chiến.

### Icon có thể dùng

ri-sword-line ri-shield-line ri-fire-fill ri-drop-fill ri-skull-line ri-ghost-2-line ri-eye-line ri-eye-2-line ri-star-line ri-moon-foggy-line ri-flashlight-line ri-brain-line ri-heart-pulse-line ri-knife-blood-line ri-focus-3-line ri-alarm-warning-line ri-vip-crown-line ri-user-smile-line ri-chat-smile-2-line ri-group-line ri-book-open-line ri-tools-line ri-search-eye-line ri-ancient-pavilion-line ri-treasure-map-line ri-dice-fill ri-flag-line ri-compass-3-line ri-flask-line ri-hammer-line ri-music-line ri-magic-line ri-bear-smile-line ri-ghost-smile-line ri-moon-clear-line ri-user-shared-line ri-infinity-line ri-mental-health-line ri-exchange-line ri-drop-line ri-shield-cross-line ri-restaurant-line ri-hand-heart-line ri-emotion-laugh-line ri-translate-2 ri-money-cny-box-line ri-scissors-cut-line ri-chat-poll-line ri-quill-pen-line ri-sparkling-line ri-spy-line ri-thunder-storms-line ri-footprint-line ri-pulse-line ri-gamepad-line ri-palette-line ri-seedling-line ri-bubble-chart-line ri-lightbulb-line ri-scales-3-line ri-time-line ri-fingerprint-line ri-crosshair-2-line

### Quy tắc sinh

1. 8 đặc chất phải bao phủ nhiều phân loại (positive, life_skill, double-edged, special đều phải có); không được toàn là chiến đấu, phải có xã giao, thăm dò, kỹ năng sống và song nhận kiếm
2. Bắt buộc dựa trên hành vi thực tế trong lịch sử chat; trường reason phải trích dẫn hành vi cụ thể
3. Tên phải có cá tính và hình ảnh, giống "Quái miêu chín mạng", "Phô trương thanh thế", không phải kiểu "Đại sư XX" sáo rỗng
4. Không được trùng với các đặc chất đã liệt kê ở trên
5. Không sinh đặc chất thuần tiêu cực
6. Trường reason không hiển thị cho người chơi, chỉ là căn cứ phân tích cho hệ thống

### Lưu ý quan trọng
- Nghiêm cấm xuất bất kỳ nội dung nào ngoài JSON
- Không giải thích, chỉ xuất JSON được bọc bằng tag <custom_traits>`;

    return prompt;
  };

  // \u8C03\u7528API\u751F\u6210\u7279\u8D28
  const generateCustomTraitsViaAI = async () => {
    const targetWindow = window.parent || window;
    const prompt = buildTraitGeneratePrompt();

    // \u68C0\u67E5\u5C0F\u624B\u673A\u811A\u672C\u7684PhoneAPIConfig\u662F\u5426\u53EF\u7528（\u72EC\u7ACBAPI）
    const phoneApiConfig = targetWindow.phoneForumManager?.apiConfig;
    if (phoneApiConfig && phoneApiConfig.isAvailable()) {
      // \u4F7F\u7528\u72EC\u7ACBAPI（\u4E0D\u5E26\u9884\u8BBE\u548C\u4E16\u754C\u4E66）
      console.log('[Sinh đặc chất AI] Dùng API độc lập');
      const chatData = getTraitChatData();
      let chatHistoryText = '';
      if (chatData && chatData.messages.length > 0) {
        chatData.messages.slice(-25).forEach(msg => { chatHistoryText += msg.mes + '\n'; });
      }
      const messages = [{ role: 'user', content: prompt }];
      // \u4E0D\u5E26\u9884\u8BBE\u548C\u4E16\u754C\u4E66
      const result = await phoneApiConfig.callAPI(messages, false, '');
      return result;
    }

    // \u9ED8\u8BA4：\u4F7F\u7528\u9152\u9986API（generateRaw，\u4E0D\u5E26\u9884\u8BBE\u548C\u4E16\u754C\u4E66）
    if (targetWindow.TavernHelper && targetWindow.TavernHelper.generateRaw) {
      console.log('[Sinh đặc chất AI] Dùng API Tavern (generateRaw)');
      const requestParams = {
        ordered_prompts: [
          'chat_history',
          { role: 'user', content: prompt }
        ],
        max_chat_history: 25,
        overrides: {
          world_info_before: '',
          world_info_after: '',
          chat_history: { with_depth_entries: false }
        }
      };
      return await targetWindow.TavernHelper.generateRaw(requestParams);
    }

    throw new Error('Không có API khả dụng. Hãy cấu hình API độc lập trong cài đặt điện thoại, hoặc bảo đảm TavernHelper của Tavern đang khả dụng.');
  };

  // \u89E3\u6790AI\u8FD4\u56DE\u7684\u7279\u8D28\u6570\u636E
  const parseCustomTraitsResponse = (content) => {
    if (!content) throw new Error('AI trả về nội dung rỗng');

    let jsonStr = '';
    // \u5C1D\u8BD5\u63D0\u53D6 <custom_traits> \u6807\u7B7E\u5185\u5BB9
    const tagMatch = content.match(/<custom_traits>([\s\S]*?)<\/custom_traits>/);
    if (tagMatch) {
      jsonStr = tagMatch[1].trim();
    } else {
      // \u5C1D\u8BD5\u76F4\u63A5\u89E3\u6790JSON\u6570\u7EC4
      const arrMatch = content.match(/\[[\s\S]*\]/);
      if (arrMatch) jsonStr = arrMatch[0];
    }

    if (!jsonStr) throw new Error('Không tìm thấy dữ liệu đặc chất hợp lệ');

    const traits = JSON.parse(jsonStr);
    if (!Array.isArray(traits) || traits.length === 0) throw new Error('Kết quả phân tích không phải mảng hợp lệ');

    // \u6821\u9A8C\u6BCF\u4E2A\u7279\u8D28\u7684\u5FC5\u8981\u5B57\u6BB5
    const validCategories = ['positive', 'life_skill', 'double-edged', 'special'];
    return traits.filter(t => {
      return t.name && typeof t.cost === 'number' && t.desc && t.effect
        && validCategories.includes(t.category);
    }).map(t => ({
      name: String(t.name).slice(0, 20),
      cost: Math.round(t.cost), // \u4FDD\u7559\u8D1F\u6570（\u53CC\u5203\u5251\u53EF\u4E3A\u8D1F）
      category: t.category,
      icon: t.icon || 'ri-sparkling-line',
      desc: String(t.desc).slice(0, 100),
      effect: String(t.effect).slice(0, 200),
      reason: t.reason ? String(t.reason).slice(0, 100) : ''
    }));
  };

  const showTraitShopPopup = () => {
    if (isHardcoreMode(fetchLatestMvuData())) return showWildShop();
    const { $ } = getCore();
    $(`#${SCRIPT_ID}-popup`).remove();

    const data = fetchLatestMvuData();
    const \u4EBA\u7269 = data?.\u4EBA\u7269 || {};
    const \u7279\u8D28 = \u4EBA\u7269.\u7279\u8D28 || {};
    const level = parseInt(\u4EBA\u7269.\u7B49\u7EA7) || 1;
    const currentRP = parseInt(\u4EBA\u7269.RP) || 0;
    const extraSlots = parseInt(\u4EBA\u7269.\u989D\u5916\u7279\u8D28\u69FD) || 0;
    const isHardcore = isHardcoreMode(data);

    // \u5360\u7528\u69FD\u4F4D\u7684\u7279\u8D28\u6570\u91CF（\u4EC5\u6B63\u9762 + \u751F\u6D3B\u6280\u80FD）
    const ownedTraitNames = new Set(Object.keys(\u7279\u8D28));
    const nonNegativeCount = Object.entries(\u7279\u8D28).filter(([k, v]) => isSlotOccupying(k, v)).length;

    // \u69FD\u4F4D\u8BA1\u7B97：\u57FA\u78403 + \u6BCF10\u7EA7\u989D\u59161\u4E2A + \u8D2D\u4E70\u7684\u989D\u5916\u69FD
    const baseSlots = 3;
    const bonusSlots = Math.floor(level / 10);
    const totalSlots = baseSlots + bonusSlots + extraSlots;
    const freeSlots = Math.max(0, totalSlots - nonNegativeCount);
    const needBuySlot = freeSlots <= 0;
    const slotCost = nonNegativeCount; // \u4E70\u69FD\u82B1\u8D39 = \u5F53\u524D\u5360\u7528\u69FD\u4F4D\u7684\u7279\u8D28\u6570\u91CF

    // \u5206\u7C7B\u6807\u7B7E
    const catLabels = { positive: 'Tích cực', life_skill: 'Kỹ năng sống', 'double-edged': 'Song nhận kiếm', special: 'Hiếm' };
    const categories = ['positive', 'life_skill', 'double-edged', 'special'];

    // \u6784\u5EFA\u7279\u8D28\u5217\u8868
    const buildTraitList = (cat) => {
      return TRAIT_SHOP_DATA.filter(t => t.category === cat).map(t => {
        const owned = hasOwnedShopTrait(ownedTraitNames, t);
        const canAfford = !owned && currentRP >= t.cost;
        const noSlot = !owned && needBuySlot;
        const cls = owned ? 'shop-owned' : (noSlot ? 'shop-noslot' : (!canAfford ? 'shop-poor' : ''));
        const costText = owned ? 'Đã sở hữu' : (noSlot ? 'Không còn ô' : (!canAfford ? 'Không đủ RP (-' + t.cost + ')' : '-' + t.cost + ' RP'));
        return `
          <div class="ts-card ${cls}" data-trait-name="${t.name}" data-trait-cost="${t.cost}" data-trait-cat="${t.category}">
            <div class="ts-card-top">
              <div class="ts-icon ${owned ? 'owned' : ''}"><i class="${t.icon}"></i></div>
              <div class="ts-info">
                <div class="ts-name">${t.name}</div>
                <div class="ts-cost ${owned || noSlot ? '' : 'cost-rp'}">${costText}</div>
              </div>
            </div>
            <div class="ts-desc">${t.desc}</div>
            <div class="ts-effect">${t.effect}</div>
          </div>
        `;
      }).join('');
    };

    const tabsHtml = categories.map((cat, i) =>
      `<span class="ts-tab ${i === 0 ? 'active' : ''}" data-cat="${cat}">${catLabels[cat]}</span>`
    ).join('') + (isHardcore ? '' : `<span class="ts-tab" data-cat="custom">Tự định nghĩa</span>` + `<span class="ts-tab" data-cat="ai-gen">Vòng quay số mệnh</span>`);

    const listsHtml = categories.map((cat, i) =>
      `<div class="ts-list ${i === 0 ? 'active' : ''}" data-cat="${cat}">${buildTraitList(cat)}</div>`
    ).join('') + (isHardcore ? '' : `<div class="ts-list" data-cat="custom">
      <div class="ts-custom-section" data-type="positive">
        <div class="ts-custom-header">
          <i class="ri-quill-pen-line"></i>
          <span class="ts-custom-title">Đặc chất tích cực tự định nghĩa</span>
          <span class="ts-custom-cost">-30 RP</span>
        </div>
        <div class="ts-custom-form">
          <input type="text" class="ts-custom-name" placeholder="Ví dụ: Kẻ dệt số mệnh, Mắt hư không..." maxlength="20" />
          <textarea class="ts-custom-effect" placeholder="Mô tả năng lực siêu nhiên hoặc cơ chế đặc biệt độc đáo... (tối đa 120 chữ)" maxlength="120"></textarea>
          <div class="ts-custom-charcount"><span class="ts-custom-efflen">0</span>/120</div>
          <button class="ts-custom-add" data-type="positive"><i class="ri-add-line"></i> Tạo đặc chất tự định nghĩa</button>
        </div>
      </div>
      <div class="ts-custom-section ts-custom-expertise" data-type="life_skill">
        <div class="ts-custom-header">
          <i class="ri-tools-line"></i>
          <span class="ts-custom-title">Sở trường tự định nghĩa</span>
          <span class="ts-custom-cost">-20 RP</span>
        </div>
        <div class="ts-custom-form">
          <input type="text" class="ts-custom-name" placeholder="Ví dụ: Người vẽ bản đồ, thợ ủ rượu, thợ kim hoàn..." maxlength="20" />
          <textarea class="ts-custom-effect" placeholder="Mô tả hiệu quả kỹ năng sống cấp chuyên gia... (tối đa 120 chữ)" maxlength="120"></textarea>
          <div class="ts-custom-charcount"><span class="ts-custom-efflen">0</span>/120</div>
          <button class="ts-custom-add" data-type="life_skill"><i class="ri-add-line"></i> Tạo sở trường tự định nghĩa</button>
        </div>
      </div>
    </div>` + `<div class="ts-list" data-cat="ai-gen">
      <div class="ts-fate-banner">
        <div class="ts-fate-glyph">✦</div>
        <div class="ts-fate-text">Trải nghiệm mạo hiểm của ngươi đã để lại dấu ấn trên Vòng quay số mệnh.<br>Hãy xoay vòng quay để xem số mệnh chuẩn bị gì cho ngươi.</div>
      </div>
      <button class="ts-ai-generate"><i class="ri-refresh-line"></i> Xoay Vòng quay số mệnh</button>
      <div class="ts-ai-results" style="display:none;"></div>
    </div>`);

    const slotInfo = needBuySlot
      ? `<span style="color:#c0392b;">Ô đặc chất đã đầy (${nonNegativeCount}/${totalSlots})　Tốn <b>${slotCost} RP</b> để mở rộng</span>`
      : `<span>Ô trống <b>${freeSlots}</b>/${totalSlots}</span>`;

    const popupHtml = `
      <div id="${SCRIPT_ID}-popup" class="fusion-popup-overlay">
        <div class="ts-popup">
          <button class="ts-close"><i class="ri-close-line"></i></button>
          <div class="ts-header">
            <div class="ts-title"><i class="ri-store-2-line"></i> Cửa hàng đặc chất</div>
            <div class="ts-rp"><i class="ri-copper-coin-line"></i> ${currentRP} RP</div>
          </div>
          <div class="ts-slot-bar">${slotInfo}</div>
          ${needBuySlot ? `<button class="ts-buy-slot" ${currentRP < slotCost ? 'disabled' : ''}>
            <i class="ri-add-circle-line"></i> Mua ô đặc chất (-${slotCost} RP)
          </button>` : ''}
          <div class="ts-tabs">${tabsHtml}</div>
          <div class="ts-lists">
            ${listsHtml}
          </div>
        </div>
      </div>
    `;

    $(`#${SCRIPT_ID}-panel`).append(popupHtml);

    // Tab\u5207\u6362
    $(`#${SCRIPT_ID}-popup .ts-tab`).on('click', function () {
      const cat = $(this).data('cat');
      $(`#${SCRIPT_ID}-popup .ts-tab`).removeClass('active');
      $(this).addClass('active');
      $(`#${SCRIPT_ID}-popup .ts-list`).removeClass('active');
      $(`#${SCRIPT_ID}-popup .ts-list[data-cat="${cat}"]`).addClass('active');
    });

    // \u81EA\u5B9A\u4E49\u7279\u8D28\u5B57\u6570\u7EDF\u8BA1
    $(`#${SCRIPT_ID}-popup .ts-custom-effect`).on('input', function () {
      $(this).closest('.ts-custom-form').find('.ts-custom-efflen').text($(this).val().length);
    });

    // \u521B\u5EFA\u81EA\u5B9A\u4E49\u7279\u8D28/\u4E13\u957F
    $(`#${SCRIPT_ID}-popup .ts-custom-add`).on('click', function () {
      const type = $(this).data('type');
      const $sec = $(this).closest('.ts-custom-section');
      const isLifeSkill = type === 'life_skill';
      const cost = isLifeSkill ? 20 : 30;
      const tag = isLifeSkill ? 'Kỹ năng sống' : 'Tích cực';
      const typeName = isLifeSkill ? 'sở trường' : 'đặc chất';
      const name = $sec.find('.ts-custom-name').val().trim();
      const effect = $sec.find('.ts-custom-effect').val().trim();

      if (!name) { showToast('error', `Hãy nhập tên ${typeName}`); return; }
      if (!effect) { showToast('error', `Hãy nhập hiệu quả ${typeName}`); return; }

      const freshData = fetchLatestMvuData();
      if (isHardcoreMode(freshData)) { showToast('error', `Chế độ Chó Hoang không thể tạo ${typeName} tự định nghĩa`); return; }
      const freshRP = parseInt(freshData?.\u4EBA\u7269?.RP) || 0;
      if (freshRP < cost) { showToast('error', 'Không đủ RP'); return; }

      const fresh\u7279\u8D28 = freshData?.\u4EBA\u7269?.\u7279\u8D28 || {};
      if (fresh\u7279\u8D28[name]) { showToast('error', `Đã tồn tại đặc chất cùng tên「${name}」`); return; }

      // \u68C0\u67E5\u69FD\u4F4D
      const freshNonNeg = Object.entries(fresh\u7279\u8D28).filter(([k, v]) => isSlotOccupying(k, v)).length;
      const freshLevel = parseInt(freshData?.\u4EBA\u7269?.\u7B49\u7EA7) || 1;
      const freshTotalSlots = 3 + Math.floor(freshLevel / 10) + (parseInt(freshData?.\u4EBA\u7269?.\u989D\u5916\u7279\u8D28\u69FD) || 0);
      if (freshNonNeg >= freshTotalSlots) { showToast('error', 'Không còn ô trống, hãy mua ô trước'); return; }

      showShopConfirm(`Xác nhận tốn <b style="color:var(--ts-danger,#c0392b)">${cost} RP</b> để tạo ${typeName} tự định nghĩa「<b>${name}</b>」?`, async () => {
        const latestData = fetchLatestMvuData();
        const latestPerson = latestData?.\u4EBA\u7269 || {};
        const latestRP = parseInt(latestPerson.RP, 10) || 0;
        const latestTraits = latestPerson.\u7279\u8D28 || {};
        const latestOccupied = Object.entries(latestTraits).filter(([k, v]) => isSlotOccupying(k, v)).length;
        const latestLevel = parseInt(latestPerson.\u7B49\u7EA7, 10) || 1;
        const latestSlots = 3 + Math.floor(latestLevel / 10) + (parseInt(latestPerson.\u989D\u5916\u7279\u8D28\u69FD, 10) || 0);
        if (latestTraits[name]) { showToast('error', `Đã tồn tại đặc chất cùng tên「${name}」`); return; }
        if (latestOccupied >= latestSlots) { showToast('error', 'Không còn ô trống, hãy mua ô trước'); return; }
        if (latestRP < cost) { showToast('error', 'Không đủ RP'); return; }
        const patches = [
          { op: 'replace', path: '/\u4EBA\u7269/RP', value: latestRP - cost },
          { op: 'add', path: `/\u4EBA\u7269/\u7279\u8D28/${encodeJsonPointerToken(name)}`, value: { \u6807\u7B7E: [tag], \u63CF\u8FF0: effect } }
        ];
        const success = await applyMvuPatches(patches);
        if (!success) return;
        showToast('success', `Đã tạo ${typeName}「${name}」`);
        $(`#${SCRIPT_ID}-popup`).remove();
        setTimeout(() => refreshStatusBar(), 100);
      });
    });

    // ========== AI\u5BA2\u5236\u5316\u7279\u8D28\u751F\u6210 ==========
    // \u6E32\u67D3\u547D\u8FD0\u4E4B\u8F6E\u7ED3\u679C\u5361\u7247（\u590D\u7528：\u9996\u6B21\u751F\u6210 & \u91CD\u65B0\u6253\u5F00\u5F39\u7A97\u6062\u590D\u7F13\u5B58）
    const renderFateCards = (traits) => {
      const { $ } = getCore();
      const $results = $(`#${SCRIPT_ID}-popup .ts-ai-results`);
      const $btn = $(`#${SCRIPT_ID}-popup .ts-ai-generate`);
      const cardsHtml = traits.map((t, i) => {
        return `<div class="ts-ai-card" data-ai-idx="${i}">
            <div class="ts-ai-card-top">
              <div class="ts-ai-card-icon"><i class="${t.icon || 'ri-sparkling-line'}"></i></div>
              <div class="ts-ai-card-info">
                <div class="ts-ai-card-name">${t.name}</div>
                <div class="ts-ai-card-cost">${t.cost > 0 ? '-' + t.cost : '+' + Math.abs(t.cost)} RP</div>
              </div>
            </div>
            <div class="ts-ai-card-desc">${t.desc}</div>
            <div class="ts-ai-card-effect">${t.effect}</div>
          </div>`;
      }).join('');
      $results.html(cardsHtml).css('display', 'flex');
      $btn.prop('disabled', false).html('<i class="ri-refresh-line"></i> Xoay lần nữa');

      // \u70B9\u51FBAI\u751F\u6210\u7684\u7279\u8D28\u5361\u7247 → \u8D2D\u4E70
      $results.find('.ts-ai-card').on('click', function () {
        const idx = parseInt($(this).data('ai-idx'));
        const trait = traits[idx];
        if (!trait) return;

        const freshData = fetchLatestMvuData();
        if (isHardcoreMode(freshData)) { showToast('error', 'Chế độ Chó Hoang không thể sử dụng Vòng quay số mệnh'); return; }
        const freshRP = parseInt(freshData?.\u4EBA\u7269?.RP) || 0;
        const fresh\u7279\u8D28 = freshData?.\u4EBA\u7269?.\u7279\u8D28 || {};
        if (fresh\u7279\u8D28[trait.name]) { showToast('error', `Đã tồn tại đặc chất cùng tên「${trait.name}」`); return; }
        if (freshRP < trait.cost) { showToast('error', 'Không đủ RP'); return; }

        const freshNonNeg = Object.entries(fresh\u7279\u8D28).filter(([k, v]) => isSlotOccupying(k, v)).length;
        const freshLevel = parseInt(freshData?.\u4EBA\u7269?.\u7B49\u7EA7) || 1;
        const freshTotalSlots = 3 + Math.floor(freshLevel / 10) + (parseInt(freshData?.\u4EBA\u7269?.\u989D\u5916\u7279\u8D28\u69FD) || 0);
        if (freshNonNeg >= freshTotalSlots) { showToast('error', 'Không còn ô trống'); return; }

        const catToTag = { positive: 'Tích cực', life_skill: 'Kỹ năng sống', 'double-edged': 'Hỗn hợp', special: 'Hỗn hợp' };
        const tag = (trait.category === 'double-edged' && trait.cost < 0) ? 'Tiêu cực' : (catToTag[trait.category] || 'Tích cực');

        const costMsg = trait.cost > 0
          ? `tốn <b style="color:var(--ts-danger,#c0392b)">${trait.cost} RP</b>`
          : `nhận <b style="color:var(--ts-accent,#2d6a4f)">${Math.abs(trait.cost)} RP</b>`;

        showShopConfirm(`Xác nhận ${costMsg} để khắc「<b>${trait.name}</b>」vào số mệnh của ngươi?`, async () => {
          const latestData = fetchLatestMvuData();
          const latestPerson = latestData?.\u4EBA\u7269 || {};
          const latestRP = parseInt(latestPerson.RP, 10) || 0;
          const latestTraits = latestPerson.\u7279\u8D28 || {};
          const latestOccupied = Object.entries(latestTraits).filter(([k, v]) => isSlotOccupying(k, v)).length;
          const latestLevel = parseInt(latestPerson.\u7B49\u7EA7, 10) || 1;
          const latestSlots = 3 + Math.floor(latestLevel / 10) + (parseInt(latestPerson.\u989D\u5916\u7279\u8D28\u69FD, 10) || 0);
          if (latestTraits[trait.name]) { showToast('error', `Đã tồn tại đặc chất cùng tên「${trait.name}」`); return; }
          if (latestOccupied >= latestSlots) { showToast('error', 'Không còn ô trống'); return; }
          if (latestRP < trait.cost) { showToast('error', 'Không đủ RP'); return; }
          const patches = [
            { op: 'replace', path: '/\u4EBA\u7269/RP', value: latestRP - trait.cost },
            { op: 'add', path: `/\u4EBA\u7269/\u7279\u8D28/${encodeJsonPointerToken(trait.name)}`, value: { \u6807\u7B7E: [tag], \u63CF\u8FF0: trait.effect } }
          ];
          const success = await applyMvuPatches(patches);
          if (!success) return;
          showToast('success', `Đã nhận đặc chất「${trait.name}」`);
          $(`#${SCRIPT_ID}-popup`).remove();
          setTimeout(() => refreshStatusBar(), 100);
        });
      });
    };

    // \u5982\u679C\u6709\u7F13\u5B58\u7684\u547D\u8FD0\u4E4B\u8F6E\u7ED3\u679C，\u6062\u590D\u663E\u793A
    if (!isHardcore && _cachedFateTraits && _cachedFateTraits.length > 0) {
      renderFateCards(_cachedFateTraits);
    }

    $(`#${SCRIPT_ID}-popup .ts-ai-generate`).on('click', async function () {
      const $btn = $(this);
      const $results = $(`#${SCRIPT_ID}-popup .ts-ai-results`);
      if ($btn.prop('disabled')) return;
      if (isHardcoreMode(fetchLatestMvuData())) { showToast('error', 'Chế độ Chó Hoang không thể sử dụng Vòng quay số mệnh'); return; }

      // \u7981\u7528\u6309\u94AE，\u663E\u793Aloading
      $btn.prop('disabled', true).html('<span class="ts-ai-spinner"></span> Vòng quay số mệnh đang xoay...');
      $results.hide().empty();

      try {
        const content = await generateCustomTraitsViaAI();
        const traits = parseCustomTraitsResponse(content);
        if (!traits || traits.length === 0) throw new Error('Không phân tích được đặc chất hợp lệ');

        // \u7F13\u5B58\u751F\u6210\u7ED3\u679C，\u5173\u95ED\u5F39\u7A97\u540E\u518D\u6253\u5F00\u4ECD\u53EF\u89C1
        _cachedFateTraits = traits;
        renderFateCards(traits);

      } catch (err) {
        console.error('[Sinh đặc chất AI] Thất bại:', err);
        showToast('error', 'AI sinh thất bại: ' + (err.message || 'Lỗi không xác định'));
        $btn.prop('disabled', false).html('<i class="ri-refresh-line"></i> Xoay Vòng quay số mệnh');
      }
    });

    // \u8D2D\u4E70\u69FD\u4F4D
    $(`#${SCRIPT_ID}-popup .ts-buy-slot`).on('click', function () {
      if (currentRP < slotCost) return;
      showShopConfirm(`Xác nhận tốn <b style="color:var(--ts-danger,#c0392b)">${slotCost} RP</b> để mở rộng thêm 1 ô đặc chất?`, async () => {
        const latestData = fetchLatestMvuData();
        const latestPerson = latestData?.\u4EBA\u7269 || {};
        const latestRP = parseInt(latestPerson.RP, 10) || 0;
        const latestTraits = latestPerson.\u7279\u8D28 || {};
        const latestOccupied = Object.entries(latestTraits).filter(([k, v]) => isSlotOccupying(k, v)).length;
        const latestExtraSlots = parseInt(latestPerson.\u989D\u5916\u7279\u8D28\u69FD, 10) || 0;
        const latestSlotCost = latestOccupied;
        if (latestRP < latestSlotCost) { showToast('error', 'Không đủ RP'); return; }
        const patches = [
          { op: 'replace', path: '/\u4EBA\u7269/RP', value: latestRP - latestSlotCost },
          { op: 'replace', path: '/\u4EBA\u7269/\u989D\u5916\u7279\u8D28\u69FD', value: latestExtraSlots + 1 }
        ];
        const success = await applyMvuPatches(patches);
        if (!success) return;
        showToast('success', `Đã tốn ${latestSlotCost} RP để mở rộng ô đặc chất`);
        $(`#${SCRIPT_ID}-popup`).remove();
        setTimeout(() => { refreshStatusBar(); showTraitShopPopup(); }, 100);
      });
    });

    // \u8D2D\u4E70\u7279\u8D28
    $(`#${SCRIPT_ID}-popup .ts-card`).on('click', function () {
      if ($(this).hasClass('shop-owned')) return;
      if ($(this).hasClass('shop-noslot')) {
        showToast('error', 'Không còn ô trống, hãy mua ô trước');
        return;
      }
      if ($(this).hasClass('shop-poor')) {
        showToast('error', 'Không đủ RP');
        return;
      }

      // \u91CD\u65B0\u68C0\u67E5\u69FD\u4F4D
      const freshData = fetchLatestMvuData();
      const fresh\u4EBA\u7269 = freshData?.\u4EBA\u7269 || {};
      const fresh\u7279\u8D28 = fresh\u4EBA\u7269.\u7279\u8D28 || {};
      const freshRP = parseInt(fresh\u4EBA\u7269.RP) || 0;
      const freshNonNeg = Object.entries(fresh\u7279\u8D28).filter(([k, v]) => isSlotOccupying(k, v)).length;
      const freshLevel = parseInt(fresh\u4EBA\u7269.\u7B49\u7EA7) || 1;
      const freshTotalSlots = 3 + Math.floor(freshLevel / 10) + (parseInt(fresh\u4EBA\u7269.\u989D\u5916\u7279\u8D28\u69FD) || 0);

      if (freshNonNeg >= freshTotalSlots) {
        showToast('error', 'Không còn ô trống, hãy mua ô trước');
        return;
      }

      const traitName = $(this).data('trait-name');
      const traitCost = parseInt($(this).data('trait-cost'));
      const traitCat = $(this).data('trait-cat');

      if (freshRP < traitCost) {
        showToast('error', 'Không đủ RP');
        return;
      }

      const catToType = { positive: 'Tích cực', life_skill: 'Kỹ năng sống', 'double-edged': 'Hỗn hợp', special: 'Hỗn hợp' };
      const traitType = catToType[traitCat] || 'Tích cực';
      const traitInfo = findTraitShopItem(traitName);
      const traitEffect = traitInfo ? traitInfo.effect : '';

      // \u81EA\u5B9A\u4E49\u786E\u8BA4\u5F39\u7A97
      showShopConfirm(`Xác nhận tốn <b style="color:var(--ts-danger,#c0392b)">${traitCost} RP</b> để mua「<b>${traitName}</b>」?`, async () => {
        const latestData = fetchLatestMvuData();
        if (isHardcoreMode(latestData)) return;
        const latestPerson = latestData?.\u4EBA\u7269 || {};
        const latestRP = parseInt(latestPerson.RP, 10) || 0;
        const latestTraits = latestPerson.\u7279\u8D28 || {};
        const latestOccupied = Object.entries(latestTraits).filter(([k, v]) => isSlotOccupying(k, v)).length;
        const latestLevel = parseInt(latestPerson.\u7B49\u7EA7, 10) || 1;
        const latestSlots = 3 + Math.floor(latestLevel / 10) + (parseInt(latestPerson.\u989D\u5916\u7279\u8D28\u69FD, 10) || 0);
        if (hasOwnedShopTrait(new Set(Object.keys(latestTraits)), traitInfo || { name: traitName })) {
          showToast('error', `Đã sở hữu đặc chất「${traitName}」`);
          return;
        }
        if (latestOccupied >= latestSlots) { showToast('error', 'Không còn ô trống, hãy mua ô trước'); return; }
        if (latestRP < traitCost) { showToast('error', 'Không đủ RP'); return; }
        const patches = [
          { op: 'replace', path: '/\u4EBA\u7269/RP', value: latestRP - traitCost },
          { op: 'add', path: `/\u4EBA\u7269/\u7279\u8D28/${encodeJsonPointerToken(traitName)}`, value: { \u6807\u7B7E: [traitType], \u63CF\u8FF0: traitEffect } }
        ];
        const success = await applyMvuPatches(patches);
        if (!success) return;
        showToast('success', `Đã nhận đặc chất「${traitName}」`);
        $(`#${SCRIPT_ID}-popup`).remove();
        setTimeout(() => refreshStatusBar(), 100);
      });
    });

    // PC\u7AEF\u62D6\u62FD\u6EDA\u52A8（ts-lists\u533A\u57DF）
    {
      const listsEl = $(`#${SCRIPT_ID}-popup .ts-lists`)[0];
      if (listsEl) {
        let sY = 0, sScroll = 0, sMoved = false, sPid = -1;
        listsEl.addEventListener('pointerdown', (e) => {
          if (e.pointerType === 'touch') return;
          if (e.target.closest('button, a, input, select, textarea')) return;
          sPid = e.pointerId;
          sMoved = false;
          sY = e.clientY;
          sScroll = listsEl.scrollTop;
        });
        const doc = listsEl.ownerDocument;
        doc.addEventListener('pointermove', (e) => {
          if (e.pointerId !== sPid) return;
          const dy = e.clientY - sY;
          if (Math.abs(dy) > 5) {
            sMoved = true;
            listsEl.scrollTop = sScroll - dy;
          }
        });
        doc.addEventListener('pointerup', (e) => {
          if (e.pointerId !== sPid) return;
          sPid = -1;
        });
        listsEl.addEventListener('click', (e) => {
          if (sMoved) { e.stopPropagation(); e.preventDefault(); sMoved = false; }
        }, true);
      }
    }

    // \u5173\u95ED\u5F39\u7A97
    $(`#${SCRIPT_ID}-popup`).on('click', function (e) {
      if (e.target === this || $(e.target).closest('.ts-close').length) {
        $(this).remove();
      }
    });
  };

  // ==================== \u88C5\u5907\u7BB1\u5F39\u7A97（\u5E26\u7A7F\u6234\u529F\u80FD）====================

  /**
   * \u663E\u793A\u88C5\u5907\u7BB1\u7269\u54C1\u5F39\u7A97（\u5E26\u7A7F\u6234\u6309\u94AE）
   * @param {string} equipKey - \u88C5\u5907\u7BB1\u4E2D\u7684key (\u5982 "\u708E\u9B54\u4E4B\u5203_1")
   * @param {object} equipData - \u88C5\u5907\u6570\u636E
   */
  const showEquipBoxPopup = (equipKey, equipData) => {
    const { $ } = getCore();

    // \u79FB\u9664\u5DF2\u5B58\u5728\u7684\u5F39\u7A97
    $(`#${SCRIPT_ID}-popup`).remove();

    const type = equipData.\u7C7B\u578B || '\u6B66\u5668';
    const slot = equipData.\u90E8\u4F4D || '';
    const targetSlot = resolveEquipTargetSlot(equipData);
    const isSpecialSlot = isSpecialEquipSlot(targetSlot);
    const isShieldItem = isShieldLikeEquip(equipData);
    const quality = normalizeQualityName(equipData.\u54C1\u8D28 || '\u666E\u901A');
    const qualityColor = getQualityColor(quality);
    const name = equipData.\u540D\u79F0 || equipKey.replace(/_\d+$/, '');
    const enhance = equipData.\u5F3A\u5316\u7B49\u7EA7 || 0;
    const enhanceDisplay = enhance > 0 ? `+${enhance}` : '';
    const enhanceDataVal = enhance > 0 ? `+${enhance}` : '0';

    // \u6839\u636E\u7C7B\u578B\u6784\u5EFA\u5185\u5BB9
    let content = '';
    let slotName = '';
    if (isSpecialSlot) {
      content = buildFusionSpecialContent(equipData);
      slotName = SPECIAL_EQUIP_SLOT;
    } else if (type === '\u6B66\u5668') {
      content = buildFusionWeaponContent(equipData);
      slotName = '\u6B66\u5668';
    } else if (type === '\u9632\u5177' || isShieldItem) {
      content = buildFusionArmorContent(equipData, 'armor');
      slotName = slot || (isShieldItem ? '\u76FE\u724C' : '\u9632\u5177');
    } else if (type === '\u9996\u9970') {
      content = buildFusionArmorContent(equipData, 'accessory');
      slotName = slot || '\u9996\u9970';
    }

    const headerHtml = `
      <div class="f-header">
        <div class="f-meta-row">
          <span class="f-quality">${escapeFusionText(translateStatusBarRuntimeText(quality))}</span>
          <span class="f-type">// ${escapeFusionText(translateStatusBarRuntimeText(slotName))}</span>
        </div>
        <div class="f-title-row">
          <span class="f-enhance" data-val="${enhanceDataVal}">${enhanceDisplay}</span>
          <span class="f-name">${escapeFusionText(translateStatusBarRuntimeText(name))}</span>
        </div>
      </div>
    `;

    // \u68C0\u67E5\u662F\u5426\u53EF\u4EE5\u7A7F\u6234
    const canEquip = mvuState.ready || mvuState.check();

    // \u526F\u624B\u89C4\u5219（\u6CF0\u5766\u4E4B\u63E1 / \u53CC\u6781\u6B66\u88C5）
    const data = fetchLatestMvuData();
    const offhandRule = getOffhandRuleState(data?.\u4EBA\u7269 || {});

    let actionsHtml = '';
    if (canEquip) {
      const actionTargetSlot = isSpecialSlot
        ? SPECIAL_EQUIP_SLOT
        : (() => {
          if (type === '\u6B66\u5668') return equipData.\u90E8\u4F4D || '\u4E3B\u624B';
          if (isShieldItem) return equipData.\u90E8\u4F4D || '\u76FE\u724C';
          if (type === '\u9632\u5177') return equipData.\u90E8\u4F4D || '\u4E0A\u8863';
          if (type === '\u9996\u9970') return equipData.\u90E8\u4F4D || '\u9879\u94FE';
          return equipData.\u90E8\u4F4D || slot;
        })();
      const isOffhandWeaponCandidate = type === '\u6B66\u5668' && ['\u4E3B\u624B', '\u526F\u624B', ''].includes(String(equipData.\u90E8\u4F4D || '').trim());

      if (!isSpecialSlot && isOffhandWeaponCandidate && offhandRule.canUseOffhandWeapon) {
        actionsHtml = `
          <div class="f-actions f-actions-dual">
            <button class="f-action-btn equip-btn" data-key="${equipKey}" data-type="${type}" data-slot="\u4E3B\u624B">
              <i class="ri-sword-line"></i> Vũ khí chính
            </button>
            <button class="f-action-btn equip-btn equip-offhand-btn" data-key="${equipKey}" data-type="\u526F\u6B66\u5668" data-slot="\u526F\u624B">
              <i class="ri-sword-fill"></i> Vũ khí phụ
            </button>
          </div>
        `;
      } else if (!isSpecialSlot && isShieldItem && offhandRule.canUseOffhandShield) {
        actionsHtml = `
          <div class="f-actions">
            <button class="f-action-btn equip-btn" data-key="${equipKey}" data-type="${type}" data-slot="\u526F\u624B">
              <i class="ri-shield-line"></i> Trang bị khiên
            </button>
          </div>
        `;
      } else {
        actionsHtml = `
          <div class="f-actions">
            <button class="f-action-btn equip-btn" data-key="${equipKey}" data-type="${type}" data-slot="${actionTargetSlot}">
              <i class="${isSpecialSlot ? 'ri-apps-2-line' : 'ri-shirt-line'}"></i> ${isSpecialSlot ? 'Trang bị vào ô đặc biệt' : 'Mặc'}
            </button>
          </div>
        `;
      }
    }

    const popupHtml = `
      <div id="${SCRIPT_ID}-popup" class="fusion-popup-overlay">
        <div class="fusion-card" style="--quality-color: ${qualityColor}">
          <button class="popup-close" type="button" title="Đóng" aria-label="Đóng"><i class="ri-close-line" aria-hidden="true"></i></button>
          ${headerHtml}
          ${content}
          ${actionsHtml}
        </div>
      </div>
    `;

    $(`#${SCRIPT_ID}-panel`).append(popupHtml);

    // \u7ED1\u5B9A\u5173\u95ED\u4E8B\u4EF6
    $(`#${SCRIPT_ID}-popup`).on('click', function (e) {
      if (e.target === this || $(e.target).closest('.popup-close').length) {
        $(this).remove();
      }
    });

    // \u7ED1\u5B9A\u7A7F\u6234\u6309\u94AE\u4E8B\u4EF6
    if (canEquip) {
      $(`#${SCRIPT_ID}-popup .equip-btn`).on('click', function () {
        const key = $(this).attr('data-key');
        const eqSlot = $(this).attr('data-slot');
        equipItem(key, eqSlot);
        $(`#${SCRIPT_ID}-popup`).remove();
      });
    }
  };

  /**
   * \u663E\u793A\u5DF2\u88C5\u5907\u7269\u54C1\u5F39\u7A97（\u5E26\u8131\u4E0B\u6309\u94AE）
   * @param {string} type - 'weapon' | 'armor' | 'accessory'
   * @param {string} slotName - \u69FD\u4F4D\u540D\u79F0
   * @param {object} data - \u88C5\u5907\u6570\u636E
   */
  const showEquippedPopup = (type, slotName, data, equipKey = '') => {
    const { $ } = getCore();
    const currentData = fetchLatestMvuData();
    const hideWeaponLevel = isAmberSwordWorldView(currentData);

    // \u79FB\u9664\u5DF2\u5B58\u5728\u7684\u5F39\u7A97
    $(`#${SCRIPT_ID}-popup`).remove();

    const quality = normalizeQualityName(data.\u54C1\u8D28 || '\u666E\u901A');
    const qualityColor = getQualityColor(quality);
    const name = data.\u540D\u79F0 || slotName;
    const enhance = data.\u5F3A\u5316\u7B49\u7EA7 || 0;
    const enhanceDisplay = enhance > 0 ? `+${enhance}` : '';
    const enhanceDataVal = enhance > 0 ? `+${enhance}` : '0';

    let content = '';
    switch (type) {
      case 'weapon':
        content = buildFusionWeaponContent(data, { showLevel: !hideWeaponLevel });
        break;
      case 'offhand':
        content = isShieldLikeEquip(data) && getEquipType(data) !== '\u6B66\u5668'
          ? buildFusionArmorContent(data, 'armor')
          : buildFusionWeaponContent(data, { showLevel: !hideWeaponLevel });
        break;
      case 'armor':
      case 'accessory':
        content = buildFusionArmorContent(data, type);
        break;
      case 'special':
        content = buildFusionSpecialContent(data);
        break;
      default:
        return;
    }

    const headerHtml = `
      <div class="f-header">
        <div class="f-meta-row">
          <span class="f-quality">${escapeFusionText(translateStatusBarRuntimeText(quality))}</span>
          <span class="f-type">// ${escapeFusionText(translateStatusBarRuntimeText(slotName))}</span>
        </div>
        <div class="f-title-row">
          <span class="f-enhance" data-val="${enhanceDataVal}">${enhanceDisplay}</span>
          <span class="f-name">${escapeFusionText(translateStatusBarRuntimeText(name))}</span>
        </div>
      </div>
    `;

    // \u68C0\u67E5\u662F\u5426\u53EF\u4EE5\u8131\u4E0B
    const canUnequip = mvuState.ready || mvuState.check();
    const actionsHtml = canUnequip ? `
      <div class="f-actions">
        <button class="f-action-btn unequip-btn" data-type="${type}" data-slot="${slotName}" data-equip-key="${equipKey}">
          <i class="ri-logout-box-line"></i> Tháo ra
        </button>
      </div>
    ` : '';

    const popupHtml = `
      <div id="${SCRIPT_ID}-popup" class="fusion-popup-overlay">
        <div class="fusion-card" style="--quality-color: ${qualityColor}">
          <button class="popup-close" type="button" title="Đóng" aria-label="Đóng"><i class="ri-close-line" aria-hidden="true"></i></button>
          ${headerHtml}
          ${content}
          ${actionsHtml}
        </div>
      </div>
    `;

    $(`#${SCRIPT_ID}-panel`).append(popupHtml);

    // \u7ED1\u5B9A\u5173\u95ED\u4E8B\u4EF6
    $(`#${SCRIPT_ID}-popup`).on('click', function (e) {
      if (e.target === this || $(e.target).closest('.popup-close').length) {
        $(this).remove();
      }
    });

    // \u7ED1\u5B9A\u8131\u4E0B\u6309\u94AE\u4E8B\u4EF6
    if (canUnequip) {
      $(`#${SCRIPT_ID}-popup .unequip-btn`).on('click', function () {
        const eqSlot = $(this).attr('data-slot');
        const directKey = $(this).attr('data-equip-key') || '';
        if (directKey) {
          unequipItem(directKey);
        } else {
          const gameData = fetchLatestMvuData();
          const latestEquipList = gameData?.\u4EBA\u7269?.\u88C5\u5907\u5217\u8868 || {};
          const entry = findEquippedEntryBySlot(latestEquipList, eqSlot);
          if (entry) unequipItem(entry[0]);
        }
        $(`#${SCRIPT_ID}-popup`).remove();
      });
    }
  };

  // ==================== \u88C5\u5907\u7A7F\u8131\u6838\u5FC3\u903B\u8F91 ====================
  let equipSwitchInFlight = false;

  /**
   * \u7A7F\u6234\u88C5\u5907：\u5C06\u88C5\u5907\u7BB1\u6807\u8BB0\u8BBE\u4E3Afalse
   * @param {string} equipKey - \u88C5\u5907\u5217\u8868\u4E2D\u7684key
   * @param {string} targetSlot - \u76EE\u6807\u69FD\u4F4D (\u4E3B\u624B/\u526F\u624B/\u62A4\u80A9/\u4E0A\u8863/...)
   */
  const equipItem = async (equipKey, targetSlot) => {
    if (equipSwitchInFlight) {
      showToast('info', 'Đang xử lý thao tác trang bị, vui lòng thử lại sau');
      return;
    }
    equipSwitchInFlight = true;
    try {
      if (blockActionInBattle('Không thể thay trang bị trong chiến đấu')) return;
      const data = fetchLatestMvuData();
      const \u88C5\u5907\u5217\u8868 = data?.\u4EBA\u7269?.\u88C5\u5907\u5217\u8868 || {};
      const equipData = \u88C5\u5907\u5217\u8868[equipKey];
      let normalizedTargetSlot = isSpecialEquipSlot(targetSlot) ? SPECIAL_EQUIP_SLOT : String(targetSlot || '').trim();

      if (!equipData) {
        showToast('error', 'Trang bị không tồn tại');
        return;
      }

      // \u7A7F\u6234\u7B49\u7EA7\u9650\u5236：\u6700\u591A\u5141\u8BB8\u7A7F\u6234\u9AD8\u4E8E\u4EBA\u726915\u7EA7\u7684\u88C5\u5907
      const charLevel = parseInt(data?.\u4EBA\u7269?.\u7B49\u7EA7, 10) || 1;
      const equipLevel = parseInt(equipData?.\u7B49\u7EA7, 10) || 1;
      const maxAllowedLevel = charLevel + 15;
      if (equipLevel > maxAllowedLevel) {
        showPanelConfirm(
          `Không đủ cấp yêu cầu<br>Cấp hiện tại: ${charLevel}<br>Giới hạn trang bị có thể mặc: ${maxAllowedLevel}<br>Cấp trang bị: ${equipLevel}`,
          () => { }
        );
        return;
      }

      const offhandRule = getOffhandRuleState(data?.\u4EBA\u7269 || {});
      const equipType = getEquipType(equipData);
      const equipStoredSlot = getEquipStoredSlot(equipData);
      const isShieldItem = isShieldLikeEquip(equipData);
      const isWeaponItem = equipType === '\u6B66\u5668';
      const isOffhandWeaponCandidate = isWeaponItem && ['\u4E3B\u624B', '\u526F\u624B', ''].includes(equipStoredSlot);
      let fallbackToSpecialSlot = false;

      if (normalizedTargetSlot === '\u76FE\u724C') {
        if (isShieldItem && offhandRule.canUseOffhandShield) {
          normalizedTargetSlot = '\u526F\u624B';
        } else {
          fallbackToSpecialSlot = true;
        }
      } else if (normalizedTargetSlot === '\u526F\u624B') {
        const canEquipOffhand = (isOffhandWeaponCandidate && offhandRule.canUseOffhandWeapon)
          || (isShieldItem && offhandRule.canUseOffhandShield);
        if (!canEquipOffhand) fallbackToSpecialSlot = true;
      } else if (!isSpecialEquipSlot(normalizedTargetSlot) && isShieldItem) {
        if (offhandRule.canUseOffhandShield) {
          normalizedTargetSlot = '\u526F\u624B';
        } else {
          fallbackToSpecialSlot = true;
        }
      }

      if (fallbackToSpecialSlot) {
        normalizedTargetSlot = SPECIAL_EQUIP_SLOT;
        const occupiedSpecial = findEquippedEntryBySlot(\u88C5\u5907\u5217\u8868, SPECIAL_EQUIP_SLOT);
        if (occupiedSpecial && occupiedSpecial[0] !== equipKey) {
          showToast('error', 'Ô trang bị đặc biệt đã bị chiếm, không thể dùng làm ô dự phòng');
          return;
        }
      }

      const alreadyEquippedInTarget = findEquippedEntryBySlot(\u88C5\u5907\u5217\u8868, normalizedTargetSlot);
      if (equipData.\u88C5\u5907\u7BB1 === false && alreadyEquippedInTarget?.[0] === equipKey) {
        showToast('info', `Trang bị này đã được mặc ở ${translateStatusBarRuntimeText(normalizedTargetSlot)}`);
        refreshStatusBar();
        return;
      }

      const patches = [];
      const currentWarehousePaths = Array.from(new Set(getWarehousePathList(data)));
      const warehouseExitPaths = [buildWarehouseEquipPath(equipKey)];
      const equipName = typeof equipData?.\u540D\u79F0 === 'string' ? equipData.\u540D\u79F0.trim() : '';
      if (equipName && equipName !== equipKey) {
        warehouseExitPaths.push(buildWarehouseEquipPath(equipName));
      }

      // \u68C0\u67E5\u76EE\u6807\u69FD\u4F4D\u662F\u5426\u5DF2\u6709\u88C5\u5907，\u5982\u679C\u6709\u5219\u5148\u8131\u4E0B\u5230\u88C5\u5907\u7BB1
      const currentInSlot = (() => {
        const entry = findEquippedEntryBySlot(\u88C5\u5907\u5217\u8868, normalizedTargetSlot);
        return entry && entry[0] !== equipKey ? entry : null;
      })();
      if (currentInSlot) {
        const currentOriginSlot = getEquipOriginSlot(currentInSlot[1]);
        if (isSpecialEquippedItem(currentInSlot[1]) && currentOriginSlot && getEquipStoredSlot(currentInSlot[1]) !== currentOriginSlot) {
          patches.push({
            op: 'replace',
            path: `/\u4EBA\u7269/\u88C5\u5907\u5217\u8868/${encodeJsonPointerToken(currentInSlot[0])}/\u90E8\u4F4D`,
            value: currentOriginSlot
          });
        }
        patches.push({
          op: 'replace',
          path: `/\u4EBA\u7269/\u88C5\u5907\u5217\u8868/${encodeJsonPointerToken(currentInSlot[0])}/\u88C5\u5907\u7BB1`,
          value: true
        });
      }

      if (isSpecialEquipSlot(normalizedTargetSlot)) {
        const originSlot = getEquipOriginSlot(equipData) || getEquipStoredSlot(equipData);
        if (originSlot && equipData.\u539F\u59CB\u90E8\u4F4D !== originSlot) {
          patches.push({
            op: 'add',
            path: `/\u4EBA\u7269/\u88C5\u5907\u5217\u8868/${encodeJsonPointerToken(equipKey)}/\u539F\u59CB\u90E8\u4F4D`,
            value: originSlot
          });
        }
        if (getEquipStoredSlot(equipData) !== SPECIAL_EQUIP_SLOT) {
          patches.push({
            op: 'replace',
            path: `/\u4EBA\u7269/\u88C5\u5907\u5217\u8868/${encodeJsonPointerToken(equipKey)}/\u90E8\u4F4D`,
            value: SPECIAL_EQUIP_SLOT
          });
        }
      }

      // \u6B66\u5668\u88C5\u5907\u5230\u4E3B\u624B/\u526F\u624B\u65F6，\u9700\u8981\u540C\u6B65\u4FEE\u6539\u90E8\u4F4D\u5B57\u6BB5
      if ((normalizedTargetSlot === '\u4E3B\u624B' || normalizedTargetSlot === '\u526F\u624B') && equipData.\u90E8\u4F4D !== normalizedTargetSlot) {
        patches.push({
          op: 'replace',
          path: `/\u4EBA\u7269/\u88C5\u5907\u5217\u8868/${encodeJsonPointerToken(equipKey)}/\u90E8\u4F4D`,
          value: normalizedTargetSlot
        });
      }

      // \u7A7F\u4E0A：\u8BBE\u7F6E\u88C5\u5907\u7BB1=false
      patches.push({
        op: 'replace',
        path: `/\u4EBA\u7269/\u88C5\u5907\u5217\u8868/${encodeJsonPointerToken(equipKey)}/\u88C5\u5907\u7BB1`,
        value: false
      });

      const nextWarehousePaths = currentWarehousePaths.filter(path => !warehouseExitPaths.includes(path));
      if (nextWarehousePaths.length !== currentWarehousePaths.length) {
        patches.push({
          op: 'add',
          path: '/\u7CFB\u7EDF\u914D\u7F6E/\u7B80\u8BE6\u663E\u793A',
          value: {
            ...(_.cloneDeep(data?.\u7CFB\u7EDF\u914D\u7F6E?.\u7B80\u8BE6\u663E\u793A || {})),
            \u7B80\u8981\u663E\u793A\u8DEF\u5F84: nextWarehousePaths
          }
        });
      }

      // \u6A21\u62DF\u7A7F\u6234\u540E\u72B6\u6001，\u8BA1\u7B97\u88C5\u5907\u6570\u503C
      const simData = JSON.parse(JSON.stringify(data));
      if (currentInSlot) {
        if (isSpecialEquippedItem(simData.\u4EBA\u7269.\u88C5\u5907\u5217\u8868[currentInSlot[0]])) {
          const currentOriginSlot = getEquipOriginSlot(simData.\u4EBA\u7269.\u88C5\u5907\u5217\u8868[currentInSlot[0]]);
          if (currentOriginSlot) simData.\u4EBA\u7269.\u88C5\u5907\u5217\u8868[currentInSlot[0]].\u90E8\u4F4D = currentOriginSlot;
        }
        simData.\u4EBA\u7269.\u88C5\u5907\u5217\u8868[currentInSlot[0]].\u88C5\u5907\u7BB1 = true;
      }
      simData.\u4EBA\u7269.\u88C5\u5907\u5217\u8868[equipKey].\u88C5\u5907\u7BB1 = false;
      if (isSpecialEquipSlot(normalizedTargetSlot)) {
        const originSlot = getEquipOriginSlot(simData.\u4EBA\u7269.\u88C5\u5907\u5217\u8868[equipKey]) || getEquipStoredSlot(simData.\u4EBA\u7269.\u88C5\u5907\u5217\u8868[equipKey]);
        if (originSlot) simData.\u4EBA\u7269.\u88C5\u5907\u5217\u8868[equipKey].\u539F\u59CB\u90E8\u4F4D = originSlot;
        simData.\u4EBA\u7269.\u88C5\u5907\u5217\u8868[equipKey].\u90E8\u4F4D = SPECIAL_EQUIP_SLOT;
      }
      if ((normalizedTargetSlot === '\u4E3B\u624B' || normalizedTargetSlot === '\u526F\u624B') && simData.\u4EBA\u7269.\u88C5\u5907\u5217\u8868[equipKey].\u90E8\u4F4D !== normalizedTargetSlot) {
        simData.\u4EBA\u7269.\u88C5\u5907\u5217\u8868[equipKey].\u90E8\u4F4D = normalizedTargetSlot;
      }
      const recalcPatches = buildEquipRecalcPatches(simData, data);
      patches.push(...recalcPatches);

      const success = await applyMvuPatches(patches);
      if (success) {
        log.info(`Mặc trang bị: ${translateStatusBarRuntimeText(equipData.\u540D\u79F0)} → ${translateStatusBarRuntimeText(normalizedTargetSlot)}`);
        showToast('success', `Đã trang bị: ${translateStatusBarRuntimeText(equipData.\u540D\u79F0)}`);
        setTimeout(refreshStatusBar, 100);
      }
    } finally {
      equipSwitchInFlight = false;
    }
  };

  /**
   * \u8131\u4E0B\u88C5\u5907：\u5C06\u88C5\u5907\u7BB1\u6807\u8BB0\u8BBE\u4E3Atrue
   * @param {string} equipKey - \u88C5\u5907\u5217\u8868\u4E2D\u7684key
   */
  const unequipItem = async (equipKey) => {
    if (equipSwitchInFlight) {
      showToast('info', 'Đang xử lý thao tác trang bị, vui lòng thử lại sau');
      return;
    }
    equipSwitchInFlight = true;
    try {
      if (blockActionInBattle('Không thể thay trang bị trong chiến đấu')) return;
      const data = fetchLatestMvuData();
      const \u88C5\u5907\u5217\u8868 = data?.\u4EBA\u7269?.\u88C5\u5907\u5217\u8868 || {};
      const equipData = \u88C5\u5907\u5217\u8868[equipKey];

      if (!equipData || isEquipStored(equipData)) {
        showToast('warning', 'Trang bị này chưa được mặc');
        return;
      }

      const equipName = equipData.\u540D\u79F0;
      const patches = [];

      if (isSpecialEquippedItem(equipData)) {
        const originSlot = getEquipOriginSlot(equipData);
        if (originSlot && getEquipStoredSlot(equipData) !== originSlot) {
          patches.push({
            op: 'replace',
            path: `/\u4EBA\u7269/\u88C5\u5907\u5217\u8868/${encodeJsonPointerToken(equipKey)}/\u90E8\u4F4D`,
            value: originSlot
          });
        }
      }

      // \u8131\u4E0B：\u8BBE\u7F6E\u88C5\u5907\u7BB1=true（\u90E8\u4F4D\u5B57\u6BB5\u4FDD\u7559\u4E0D\u53D8）
      patches.push({
        op: 'replace',
        path: `/\u4EBA\u7269/\u88C5\u5907\u5217\u8868/${encodeJsonPointerToken(equipKey)}/\u88C5\u5907\u7BB1`,
        value: true
      });

      // \u6A21\u62DF\u8131\u4E0B\u540E\u72B6\u6001，\u91CD\u65B0\u8BA1\u7B97
      const simData = JSON.parse(JSON.stringify(data));
      if (isSpecialEquippedItem(simData.\u4EBA\u7269.\u88C5\u5907\u5217\u8868[equipKey])) {
        const originSlot = getEquipOriginSlot(simData.\u4EBA\u7269.\u88C5\u5907\u5217\u8868[equipKey]);
        if (originSlot) simData.\u4EBA\u7269.\u88C5\u5907\u5217\u8868[equipKey].\u90E8\u4F4D = originSlot;
      }
      simData.\u4EBA\u7269.\u88C5\u5907\u5217\u8868[equipKey].\u88C5\u5907\u7BB1 = true;
      const recalcPatches = buildEquipRecalcPatches(simData, data);
      patches.push(...recalcPatches);

      const success = await applyMvuPatches(patches);
      if (success) {
        log.info(`Tháo trang bị: ${translateStatusBarRuntimeText(equipName)}`);
        showToast('success', `Đã tháo: ${translateStatusBarRuntimeText(equipName)}`);
        setTimeout(refreshStatusBar, 100);
      }
    } finally {
      equipSwitchInFlight = false;
    }
  };

  /**
   * \u5C06\u88C5\u5907\u680F\u683C\u5F0F\u8F6C\u6362\u4E3A\u88C5\u5907\u7BB1\u683C\u5F0F
   */

  // ==================== \u88C5\u5907\u8BA1\u7B97（\u590D\u7528\u8F85\u52A9\u8BA1\u7B97\u811A\u672C\u903B\u8F91） ====================
  // \u7A7F\u8131\u88C5\u5907\u4E0D\u89E6\u53D1MVU\u66F4\u65B0\u4E8B\u4EF6，\u56E0\u6B64\u9700\u8981\u5728\u72B6\u6001\u680F\u5185\u81EA\u884C\u8BA1\u7B97

  const QUALITY_TO_DAMAGE_DICE = {
    '\u666E\u901A': '1d6', '\u7CBE\u826F': '1d8', '\u7A00\u6709': '2d8', '\u5353\u8D8A': '3d10',
    '\u4F20\u8BF4': '3d12', '\u53F2\u8BD7': '4d10', '\u795E\u8BDD': '4d12'
  };

  const QUALITY_TO_AC = {
    '\u666E\u901A': 1, '\u7CBE\u826F': 2, '\u7A00\u6709': 3, '\u5353\u8D8A': 4, '\u4F20\u8BF4': 5, '\u53F2\u8BD7': 6, '\u795E\u8BDD': 7
  };

  const DICE_EXPECTATION = {
    '1d4': 2.5, '1d6': 3.5, '1d8': 4.5, '1d10': 5.5, '1d12': 6.5,
    '2d6': 7, '2d8': 9, '2d10': 11, '2d12': 13,
    '3d6': 10.5, '3d8': 13.5, '3d10': 16.5, '3d12': 19.5,
    '4d6': 14, '4d8': 18, '4d10': 22, '4d12': 26,
    '5d10': 27.5, '5d12': 32.5, '6d10': 33, '6d12': 39
  };

  const DICE_DOWNGRADE_MAP = {
    '4d12': '4d10', '4d10': '3d12', '3d12': '3d10', '3d10': '2d8',
    '2d8': '1d8', '1d8': '1d6', '1d6': '1d4', '1d4': '1d4'
  };

  const QUALITY_MULTIPLIER = {
    '\u666E\u901A': 1.0, '\u7CBE\u826F': 1.5, '\u7A00\u6709': 2.0, '\u5353\u8D8A': 2.5,
    '\u4F20\u8BF4': 3.5, '\u53F2\u8BD7': 4.0, '\u795E\u8BDD': 5.0
  };

  const ARMOR_SLOT_COEF = { '\u4E0A\u8863': 1.5, '\u4E0B\u88C5': 1.3, '\u62A4\u80A9': 1.1, '\u978B\u5B50': 1.1, '\u8170\u5E26': 1.0, '\u76FE\u724C': 1.5 };
  const ACCESSORY_SLOT_COEF = { '\u9879\u94FE': 4.0, '\u624B\u956F': 3.0, '\u6212\u6307': 3.0 };
  const DAMAGE_REDUCTION_CAP = 50;
  const DAMAGE_REDUCTION_ALPHA = 16;
  const DAMAGE_REDUCTION_LOG_DEN = Math.log(1 + DAMAGE_REDUCTION_ALPHA); // ln(17)
  const PHYS_DEF_FULL_SCALE = 3300; // 100\u7EA7\u795E\u8BDD+10\u6EE15\u4EF6\u9632\u5177\u7406\u8BBA\u503C
  const MAG_DEF_FULL_SCALE = 5500;  // 100\u7EA7\u795E\u8BDD+10\u6EE13\u4EF6\u9996\u9970\u7406\u8BBA\u503C

  const clampReduction = (value) => Math.max(0, Math.min(DAMAGE_REDUCTION_CAP, value));

  /** \u4F24\u5BB3\u9AB0\u964D\u6863 */
  const downgradeDice = (dice, levels = 2) => {
    let result = dice;
    for (let i = 0; i < levels; i++) result = DICE_DOWNGRADE_MAP[result] || result;
    return result;
  };

  /** \u6839\u636E\u671F\u671B\u503C\u627E\u6700\u63A5\u8FD1\u7684\u4F24\u5BB3\u9AB0 */
  const findClosestDice = (expectation) => {
    let closest = '1d4', minDiff = Infinity;
    for (const [dice, exp] of Object.entries(DICE_EXPECTATION)) {
      const diff = Math.abs(exp - expectation);
      if (diff < minDiff) { minDiff = diff; closest = dice; }
    }
    return closest;
  };

  /** \u4E3B\u526F\u6B66\u5668\u4F24\u5BB3\u9AB0\u5408\u5E76（\u53EF\u9009\u526F\u624B\u964D\u6863） */
  const mergeMainOffhandDice = (mainDice, offhandDice, offhandDowngradeLevels = 2) => {
    const mainExp = DICE_EXPECTATION[mainDice] || 3.5;
    const normalizedOff = offhandDowngradeLevels > 0 ? downgradeDice(offhandDice, offhandDowngradeLevels) : offhandDice;
    const offExp = DICE_EXPECTATION[normalizedOff] || 2.5;
    return findClosestDice(mainExp + offExp);
  };

  const getWeaponCalcLevel = (weapon, characterLevel, rootData) => {
    if (isAmberSwordWorldView(rootData)) {
      return parseInt(characterLevel, 10) || 1;
    }
    return parseInt(weapon?.\u7B49\u7EA7, 10) || 1;
  };

  /** \u8BA1\u7B97\u5355\u628A\u6B66\u5668\u7684\u57FA\u7840\u6570\u503C */
  const calcWeaponBase = (weapon, characterLevel, rootData) => {
    if (!weapon || !weapon.\u540D\u79F0) return null;
    const \u54C1\u8D28 = normalizeQualityName(weapon.\u54C1\u8D28 || '\u666E\u901A');
    const \u7B49\u7EA7 = getWeaponCalcLevel(weapon, characterLevel, rootData);
    const \u54C1\u7EA7 = parseInt(weapon.\u54C1\u7EA7, 10) || 0;
    const \u5F3A\u5316\u7B49\u7EA7 = parseInt(weapon.\u5F3A\u5316\u7B49\u7EA7, 10) || 0;
    const newMode = isNewCombatValueMode(rootData);
    return {
      \u4F24\u5BB3\u9AB0: QUALITY_TO_DAMAGE_DICE[\u54C1\u8D28] || '1d6',
      \u7B49\u7EA7\u7CFB\u6570: newMode ? 1 : Math.floor(\u7B49\u7EA7 / 10) + 1,
      \u56FA\u5B9A\u4F24\u5BB3: newMode
        ? Math.max(0, Math.floor(\u7B49\u7EA7 / 4) + \u5F3A\u5316\u7B49\u7EA7)
        : Math.max(1, Math.floor(\u7B49\u7EA7 * (1 + \u5F3A\u5316\u7B49\u7EA7 * 0.1) * (1 + \u54C1\u7EA7 / 100)))
    };
  };

  /** \u8BA1\u7B97\u5C5E\u6027\u8C03\u6574\u503C\u56FA\u5B9A\u4F24\u5BB3：\u53D6\u516D\u7EF4\u6700\u9AD8\u5C5E\u6027（\u4E0A\u965040），\u5927\u4E8E10\u6BCF2\u70B9+1，\u4E58\u4EE5\u4EBA\u7269\u7B49\u7EA7\u7CFB\u6570 */
  const calcAttrFixedDmg = (\u5C5E\u6027, \u4EBA\u7269\u7B49\u7EA7, rootData = null) => {
    const attrNames = ['\u529B\u91CF', '\u654F\u6377', '\u4F53\u8D28', '\u667A\u529B', '\u611F\u77E5', '\u9B45\u529B'];
    let maxVal = 0;
    for (const name of attrNames) {
      const v = parseInt(\u5C5E\u6027[name], 10) || 10;
      if (v > maxVal) maxVal = v;
    }
    const capped = Math.min(maxVal, 40);
    const modifier = capped > 10 ? Math.floor((capped - 10) / 2) : 0;
    if (isNewCombatValueMode(rootData)) return modifier;
    const charLevelCoef = Math.floor((parseInt(\u4EBA\u7269\u7B49\u7EA7, 10) || 1) / 10) + 1;
    return modifier * charLevelCoef;
  };

  /** \u7A7A\u6B66\u5668\u515C\u5E95：\u6309\u4EBA\u7269\u7B49\u7EA7\u751F\u6210 1d4 \u57FA\u7840\u9762\u677F（\u57FA\u7840\u56FA\u4F24=\u4EBA\u7269\u7B49\u7EA7） */
  const calcUnarmedBase = (\u4EBA\u7269\u7B49\u7EA7, rootData = null) => {
    const level = parseInt(\u4EBA\u7269\u7B49\u7EA7, 10) || 1;
    const newMode = isNewCombatValueMode(rootData);
    return {
      \u4F24\u5BB3\u9AB0: '1d4',
      \u7B49\u7EA7\u7CFB\u6570: newMode ? 1 : Math.floor(level / 10) + 1,
      \u56FA\u5B9A\u4F24\u5BB3: newMode ? 0 : Math.max(1, level)
    };
  };

  /** \u57FA\u4E8E\u7A7F\u8131\u524D\u540E\u88C5\u5907\u52A0\u6210\u5DEE\u503C，\u63A8\u5BFC“\u672C\u6B21\u5E94\u751F\u6548”\u7684\u516D\u7EF4\u6700\u7EC8\u5C5E\u6027\u5FEB\u7167 */
  const buildAttrSnapshotWithEquipDelta = (\u5C5E\u6027, prevBonuses, newBonuses) => {
    const attrNames = ['\u529B\u91CF', '\u654F\u6377', '\u4F53\u8D28', '\u667A\u529B', '\u611F\u77E5', '\u9B45\u529B'];
    const snapshot = {};
    for (const name of attrNames) {
      const currentVal = parseInt(\u5C5E\u6027?.[name], 10) || 10;
      const prevBonus = parseFloat(prevBonuses?.[name]) || 0;
      const newBonus = parseFloat(newBonuses?.[name]) || 0;
      snapshot[name] = currentVal - prevBonus + newBonus;
    }
    return snapshot;
  };

  /** \u8BA1\u7B97\u9632\u5177\u9632\u5FA1\u529B */
  const calcArmorDefense = (armor, slotName) => {
    if (!armor || !armor.\u540D\u79F0) return 0;
    const \u7B49\u7EA7 = parseInt(armor.\u7B49\u7EA7, 10) || 1;
    const \u54C1\u7EA7 = parseInt(armor.\u54C1\u7EA7, 10) || 0;
    return Math.floor(\u7B49\u7EA7 * (ARMOR_SLOT_COEF[slotName] || 1) * (QUALITY_MULTIPLIER[normalizeQualityName(armor.\u54C1\u8D28)] || 1) * (1 + \u54C1\u7EA7 / 100));
  };

  /** \u8BA1\u7B97\u9996\u9970\u9632\u5FA1\u529B */
  const calcAccessoryDefense = (acc, slotName) => {
    if (!acc || !acc.\u540D\u79F0) return 0;
    const \u7B49\u7EA7 = parseInt(acc.\u7B49\u7EA7, 10) || 1;
    const \u54C1\u7EA7 = parseInt(acc.\u54C1\u7EA7, 10) || 0;
    return Math.floor(\u7B49\u7EA7 * (ACCESSORY_SLOT_COEF[slotName] || 3) * (QUALITY_MULTIPLIER[normalizeQualityName(acc.\u54C1\u8D28)] || 1) * (1 + \u54C1\u7EA7 / 100));
  };

  /** \u9632\u5FA1\u529B\u6298\u7B97\u51CF\u4F24\u767E\u5206\u6BD4（\u9012\u51CF\u6536\u76CA\u66F2\u7EBF） */
  const defenseToReduction = (defense, fullScaleDefense) => {
    const val = Math.max(0, parseFloat(defense) || 0);
    const scale = fullScaleDefense > 0 ? (val / fullScaleDefense) : 0;
    const raw = DAMAGE_REDUCTION_CAP * Math.log(1 + DAMAGE_REDUCTION_ALPHA * scale) / DAMAGE_REDUCTION_LOG_DEN;
    return clampReduction(Math.round(raw));
  };

  /** \u8BA1\u7B97AC (\u7EDF\u4E00\u88C5\u5907\u5217\u8868\u7248) */
  const calcAC = (\u88C5\u5907\u5217\u8868, \u79CD\u65CF, \u5F53\u524DAC) => {
    // \u9F99\u7CBE\u79CD「\u4E0D\u673D\u9CDE\u7247」：AC\u4FDD\u5E9518，\u4E0D\u53D7\u88C5\u5907\u9632\u5FA1\u52A0\u6210
    if (\u79CD\u65CF === '\u9F99\u7CBE\u79CD') return Math.max(18, parseInt(\u5F53\u524DAC, 10) || 0);
    if (!\u88C5\u5907\u5217\u8868) return 10;
    let maxBonus = 0;
    Object.values(\u88C5\u5907\u5217\u8868).forEach(item => {
      if (item && (item.\u7C7B\u578B === '\u9632\u5177' || isShieldLikeEquip(item)) && isEquipEquipped(item) && !isSpecialEquippedItem(item) && item.\u54C1\u8D28) {
        maxBonus = Math.max(maxBonus, QUALITY_TO_AC[normalizeQualityName(item.\u54C1\u8D28)] || 0);
      }
    });
    return 10 + maxBonus;
  };

  // --- \u5C5E\u6027\u52A0\u6210\u6620\u5C04\u8868 ---
  // key: \u5C5E\u6027\u52A0\u6210\u4E2D\u7684\u5C5E\u6027\u540D → value: { path: JSON Patch\u8DEF\u5F84, base: \u57FA\u7840\u503C }
  const BONUS_ATTR_MAP = {
    // \u516D\u7EF4\u5C5E\u6027
    '\u529B\u91CF': { path: '/\u4EBA\u7269/\u5C5E\u6027/\u529B\u91CF', base: 10 },
    '\u654F\u6377': { path: '/\u4EBA\u7269/\u5C5E\u6027/\u654F\u6377', base: 10 },
    '\u4F53\u8D28': { path: '/\u4EBA\u7269/\u5C5E\u6027/\u4F53\u8D28', base: 10 },
    '\u667A\u529B': { path: '/\u4EBA\u7269/\u5C5E\u6027/\u667A\u529B', base: 10 },
    '\u611F\u77E5': { path: '/\u4EBA\u7269/\u5C5E\u6027/\u611F\u77E5', base: 10 },
    '\u9B45\u529B': { path: '/\u4EBA\u7269/\u5C5E\u6027/\u9B45\u529B', base: 10 },
    // \u6218\u6597\u5C5E\u6027
    '\u66B4\u51FB\u7387': { path: '/\u4EBA\u7269/\u6218\u6597\u5C5E\u6027/\u66B4\u51FB\u7387', base: 0 },
    '\u66B4\u51FB\u4F24\u5BB3': { path: '/\u4EBA\u7269/\u6218\u6597\u5C5E\u6027/\u66B4\u51FB\u4F24\u5BB3', base: 1.5 },
    '\u7269\u7406\u51CF\u4F24': { path: '/\u4EBA\u7269/\u6218\u6597\u5C5E\u6027/\u7269\u7406\u51CF\u4F24', base: 0 },
    '\u9B54\u6CD5\u51CF\u4F24': { path: '/\u4EBA\u7269/\u6218\u6597\u5C5E\u6027/\u9B54\u6CD5\u51CF\u4F24', base: 0 },
    // \u8D44\u6E90
    '\u751F\u547D\u503C\u4E0A\u9650': { path: '/\u4EBA\u7269/\u751F\u547D\u503C\u4E0A\u9650', base: 1 }
  };

  // \u6280\u80FD\u9636\u4F4D\u679A\u4E3E (\u7528\u4E8E\u88C5\u5907\u5C5E\u6027\u52A0\u6210\u4E2D\u7684\u6280\u80FD\u7B49\u7EA7\u52A0\u6210)
  const SKILL_TIER_KEYS = ['\u57FA\u7840', '\u8F6C\u804C', '\u8FDB\u9636', '\u5FC5\u6740', '\u5965\u4E49', '\u89C9\u9192\u4E00', '\u89C9\u9192\u4E8C', '\u89C9\u9192\u4E09'];
  // "\u5168\u6280\u80FD"\u5C55\u5F00\u7684\u9636\u4F4D（\u4E0D\u542B\u89C9\u9192）
  const ALL_SKILL_TIERS = ['\u57FA\u7840', '\u8F6C\u804C', '\u8FDB\u9636', '\u5FC5\u6740', '\u5965\u4E49'];

  /**
   * \u6536\u96C6\u6240\u6709\u5DF2\u7A7F\u6234\u88C5\u5907\u7684\u5C5E\u6027\u52A0\u6210\u603B\u548C (\u7EDF\u4E00\u88C5\u5907\u5217\u8868\u7248)
   * @param {object} \u88C5\u5907\u5217\u8868 - \u88C5\u5907\u5217\u8868\u6570\u636E
   * @returns {object} - { [\u5C5E\u6027\u540D]: \u603B\u52A0\u6210\u503C }
   */
  const collectAllEquipBonuses = (\u88C5\u5907\u5217\u8868) => {
    const totals = {};

    // \u904D\u5386\u6240\u6709\u88C5\u5907，\u53EA\u7EDF\u8BA1\u5DF2\u7A7F\u6234\u7684（\u88C5\u5907\u7BB1=false）
    Object.values(\u88C5\u5907\u5217\u8868 || {}).forEach(eq => {
      if (!eq || !eq.\u540D\u79F0 || isEquipStored(eq)) return;
      const bonus = eq.\u5C5E\u6027\u52A0\u6210 || {};
      Object.entries(bonus).forEach(([key, val]) => {
        const v = parseFloat(val) || 0;
        const normalizedKey = normalizeSkillTierKey(normalizeEquipShopBonusKey(key));
        if (normalizedKey === '\u5168\u6280\u80FD') {
          // \u5C55\u5F00\u4E3A\u57FA\u7840~\u5965\u4E49\u5404\u52A0\u5BF9\u5E94\u6570\u503C
          ALL_SKILL_TIERS.forEach(tier => {
            totals[tier] = (totals[tier] || 0) + v;
          });
        } else if (BONUS_ATTR_MAP[normalizedKey] || SKILL_TIER_KEYS.includes(normalizedKey)) {
          totals[normalizedKey] = (totals[normalizedKey] || 0) + v;
        }
      });
    });

    return totals;
  };

  /**
   * \u7A7F\u8131\u88C5\u5907\u540E\u91CD\u65B0\u8BA1\u7B97\u6240\u6709\u88C5\u5907\u76F8\u5173\u6570\u503C，\u8FD4\u56DE\u989D\u5916\u7684 patches (\u7EDF\u4E00\u88C5\u5907\u5217\u8868\u7248)
   * @param {object} data - \u5F53\u524D\u5B8C\u6574\u6E38\u620F\u6570\u636E（\u5DF2\u5E94\u7528\u7A7F\u8131patch\u540E\u7684\u72B6\u6001）
   * @param {object} prevData - \u7A7F\u8131\u524D\u7684\u5B8C\u6574\u6E38\u620F\u6570\u636E（\u7528\u4E8E\u8BA1\u7B97\u5C5E\u6027\u5DEE\u503C）
   * @returns {Array} - \u9700\u8981\u8FFD\u52A0\u7684 patches
   */
  const buildEquipRecalcPatches = (data, prevData) => {
    const patches = [];
    const \u88C5\u5907\u5217\u8868 = data?.\u4EBA\u7269?.\u88C5\u5907\u5217\u8868 || {};
    const prev\u88C5\u5907\u5217\u8868 = prevData?.\u4EBA\u7269?.\u88C5\u5907\u5217\u8868 || {};
    const \u4EBA\u7269 = data?.\u4EBA\u7269 || {};
    const \u79CD\u65CF = \u4EBA\u7269.\u79CD\u65CF || '';
    const offhandRule = getOffhandRuleState(\u4EBA\u7269);
    const prevBonuses = collectAllEquipBonuses(prev\u88C5\u5907\u5217\u8868);
    const newBonuses = collectAllEquipBonuses(\u88C5\u5907\u5217\u8868);
    const nextAttrSnapshot = buildAttrSnapshotWithEquipDelta(\u4EBA\u7269?.\u5C5E\u6027 || {}, prevBonuses, newBonuses);
    const attrFixedDmg = calcAttrFixedDmg(nextAttrSnapshot, \u4EBA\u7269?.\u7B49\u7EA7, data);

    // \u4ECE\u88C5\u5907\u5217\u8868\u4E2D\u6309\u90E8\u4F4D\u67E5\u627E\u5DF2\u7A7F\u6234\u88C5\u5907
    let mainWeapon = null, mainWeaponKey = null;
    let offWeapon = null, offWeaponKey = null;

    Object.entries(\u88C5\u5907\u5217\u8868).forEach(([key, item]) => {
      if (!item || !item.\u540D\u79F0 || isEquipStored(item)) return;

      if (item.\u7C7B\u578B === '\u6B66\u5668') {
        if (item.\u90E8\u4F4D === '\u4E3B\u624B') { mainWeapon = item; mainWeaponKey = key; }
        if (item.\u90E8\u4F4D === '\u526F\u624B') { offWeapon = item; offWeaponKey = key; }
      }
    });

    // 1. \u526F\u624B\u6B66\u5668\u81EA\u8EAB\u57FA\u7840\u6570\u503C（\u6709\u526F\u624B\u6B66\u5668\u6743\u9650\u65F6\u751F\u6548）
    if (offhandRule.canUseOffhandWeapon && offWeapon && offWeapon.\u540D\u79F0 && !isSpecialEquippedItem(offWeapon)) {
      const offBase = calcWeaponBase(offWeapon, \u4EBA\u7269?.\u7B49\u7EA7, data);
      if (offBase) {
        patches.push(
          { op: 'replace', path: `/\u4EBA\u7269/\u88C5\u5907\u5217\u8868/${encodeJsonPointerToken(offWeaponKey)}/\u4F24\u5BB3\u9AB0`, value: offBase.\u4F24\u5BB3\u9AB0 },
          { op: 'replace', path: `/\u4EBA\u7269/\u88C5\u5907\u5217\u8868/${encodeJsonPointerToken(offWeaponKey)}/\u7B49\u7EA7\u7CFB\u6570`, value: offBase.\u7B49\u7EA7\u7CFB\u6570 },
          { op: 'replace', path: `/\u4EBA\u7269/\u88C5\u5907\u5217\u8868/${encodeJsonPointerToken(offWeaponKey)}/\u56FA\u5B9A\u4F24\u5BB3`, value: offBase.\u56FA\u5B9A\u4F24\u5BB3 }
        );
      }
    }

    // 2. \u4E3B\u6B66\u5668\u8BA1\u7B97
    if (mainWeapon && mainWeapon.\u540D\u79F0) {
      const base = calcWeaponBase(mainWeapon, \u4EBA\u7269?.\u7B49\u7EA7, data);
      if (base) {
        let finalDice = base.\u4F24\u5BB3\u9AB0;
        let finalFixed = base.\u56FA\u5B9A\u4F24\u5BB3;

        // \u526F\u624B\u6B66\u5668\u5408\u5E76：\u9ED8\u8BA4\u526F\u624B\u964D2\u6863；\u82E5\u540C\u65F6\u62E5\u6709\u6CF0\u5766\u4E4B\u63E1+\u53CC\u6781\u6B66\u88C5，\u5219\u4E3B\u624B+1\u6863\u4E14\u526F\u624B\u4E0D\u964D\u6863
        if (offhandRule.canUseOffhandWeapon && offWeapon && offWeapon.\u540D\u79F0 && !isSpecialEquippedItem(offWeapon)) {
          const offBase = calcWeaponBase(offWeapon, \u4EBA\u7269?.\u7B49\u7EA7, data);
          if (offBase) {
            const mainDiceForMerge = offhandRule.hasSynergy ? upgradeDice(base.\u4F24\u5BB3\u9AB0, 1) : base.\u4F24\u5BB3\u9AB0;
            const offhandDowngradeLevels = offhandRule.hasSynergy ? 0 : 2;
            finalDice = mergeMainOffhandDice(mainDiceForMerge, offBase.\u4F24\u5BB3\u9AB0, offhandDowngradeLevels);
            finalFixed = base.\u56FA\u5B9A\u4F24\u5BB3 + Math.floor(offBase.\u56FA\u5B9A\u4F24\u5BB3 / 2);
          }
        }

        patches.push(
          { op: 'replace', path: `/\u4EBA\u7269/\u88C5\u5907\u5217\u8868/${encodeJsonPointerToken(mainWeaponKey)}/\u4F24\u5BB3\u9AB0`, value: finalDice },
          { op: 'replace', path: `/\u4EBA\u7269/\u88C5\u5907\u5217\u8868/${encodeJsonPointerToken(mainWeaponKey)}/\u7B49\u7EA7\u7CFB\u6570`, value: base.\u7B49\u7EA7\u7CFB\u6570 },
          { op: 'replace', path: `/\u4EBA\u7269/\u88C5\u5907\u5217\u8868/${encodeJsonPointerToken(mainWeaponKey)}/\u56FA\u5B9A\u4F24\u5BB3`, value: finalFixed },
          // \u540C\u6B65\u66F4\u65B0\u6B66\u5668\u9762\u677F（\u56FA\u5B9A\u4F24\u5BB3=\u6B66\u5668\u56FA\u4F24+\u5C5E\u6027\u8C03\u6574\u503C\u56FA\u4F24）
          { op: 'replace', path: `/\u4EBA\u7269/\u6218\u6597\u5C5E\u6027/\u6B66\u5668\u9762\u677F`, value: { \u4F24\u5BB3\u9AB0: finalDice, \u7B49\u7EA7\u7CFB\u6570: base.\u7B49\u7EA7\u7CFB\u6570, \u56FA\u5B9A\u4F24\u5BB3: finalFixed + attrFixedDmg } }
        );
      }
    } else {
      // \u6CA1\u6709\u4E3B\u624B\u6B66\u5668\u65F6，\u5199\u5165\u7A7A\u6B66\u5668\u515C\u5E95\u9762\u677F（1d4，\u6309\u4EBA\u7269\u7B49\u7EA7）
      const unarmed = calcUnarmedBase(\u4EBA\u7269?.\u7B49\u7EA7, data);
      patches.push(
        {
          op: 'replace',
          path: `/\u4EBA\u7269/\u6218\u6597\u5C5E\u6027/\u6B66\u5668\u9762\u677F`,
          value: {
            \u4F24\u5BB3\u9AB0: unarmed.\u4F24\u5BB3\u9AB0,
            \u7B49\u7EA7\u7CFB\u6570: unarmed.\u7B49\u7EA7\u7CFB\u6570,
            \u56FA\u5B9A\u4F24\u5BB3: unarmed.\u56FA\u5B9A\u4F24\u5BB3 + attrFixedDmg
          }
        }
      );
    }

    // 3. \u9632\u5177\u9632\u5FA1\u529B
    Object.entries(\u88C5\u5907\u5217\u8868).forEach(([key, item]) => {
      if (!item || !item.\u540D\u79F0 || isEquipStored(item)) return;
      if ((item.\u7C7B\u578B === '\u9632\u5177' || isShieldLikeEquip(item)) && !isSpecialEquippedItem(item)) {
        const armorSlot = isShieldLikeEquip(item) ? '\u76FE\u724C' : item.\u90E8\u4F4D;
        const def = calcArmorDefense(item, armorSlot);
        if (item.\u9632\u5FA1\u529B !== def) {
            patches.push({ op: 'replace', path: `/\u4EBA\u7269/\u88C5\u5907\u5217\u8868/${encodeJsonPointerToken(key)}/\u9632\u5FA1\u529B`, value: def });
        }
      }
    });

    // 4. \u9996\u9970\u9632\u5FA1\u529B
    Object.entries(\u88C5\u5907\u5217\u8868).forEach(([key, item]) => {
      if (!item || !item.\u540D\u79F0 || isEquipStored(item)) return;
      if (item.\u7C7B\u578B === '\u9996\u9970' && !isSpecialEquippedItem(item)) {
        const def = calcAccessoryDefense(item, item.\u90E8\u4F4D);
        if (item.\u9632\u5FA1\u529B !== def) {
            patches.push({ op: 'replace', path: `/\u4EBA\u7269/\u88C5\u5907\u5217\u8868/${encodeJsonPointerToken(key)}/\u9632\u5FA1\u529B`, value: def });
        }
      }
    });

    // 5. AC
    const newAC = calcAC(\u88C5\u5907\u5217\u8868, \u79CD\u65CF, \u4EBA\u7269.AC);
    if (\u4EBA\u7269.AC !== newAC) {
      patches.push({ op: 'replace', path: '/\u4EBA\u7269/AC', value: newAC });
    }

    // 6. \u7269\u7406/\u9B54\u6CD5\u51CF\u4F24\u5199\u56DE（\u57FA\u7840\u51CF\u4F24 + \u88C5\u5907\u8BCD\u6761 + \u9632\u5FA1\u6620\u5C04，\u5C01\u987650%）
    let prevArmorDefenseTotal = 0;
    let prevAccessoryDefenseTotal = 0;
    Object.values(prev\u88C5\u5907\u5217\u8868).forEach(item => {
      if (!item || !item.\u540D\u79F0 || isEquipStored(item)) return;
      if ((item.\u7C7B\u578B === '\u9632\u5177' || isShieldLikeEquip(item)) && !isSpecialEquippedItem(item)) {
        prevArmorDefenseTotal += calcArmorDefense(item, isShieldLikeEquip(item) ? '\u76FE\u724C' : item.\u90E8\u4F4D);
      }
      if (item.\u7C7B\u578B === '\u9996\u9970' && !isSpecialEquippedItem(item)) prevAccessoryDefenseTotal += calcAccessoryDefense(item, item.\u90E8\u4F4D);
    });

    let newArmorDefenseTotal = 0;
    let newAccessoryDefenseTotal = 0;
    Object.values(\u88C5\u5907\u5217\u8868).forEach(item => {
      if (!item || !item.\u540D\u79F0 || isEquipStored(item)) return;
      if ((item.\u7C7B\u578B === '\u9632\u5177' || isShieldLikeEquip(item)) && !isSpecialEquippedItem(item)) {
        newArmorDefenseTotal += calcArmorDefense(item, isShieldLikeEquip(item) ? '\u76FE\u724C' : item.\u90E8\u4F4D);
      }
      if (item.\u7C7B\u578B === '\u9996\u9970' && !isSpecialEquippedItem(item)) newAccessoryDefenseTotal += calcAccessoryDefense(item, item.\u90E8\u4F4D);
    });

    const prevCombat = prevData?.\u4EBA\u7269?.\u6218\u6597\u5C5E\u6027 || {};
    const prevEquipPhys = (prevBonuses['\u7269\u7406\u51CF\u4F24'] || 0) + defenseToReduction(prevArmorDefenseTotal, PHYS_DEF_FULL_SCALE);
    const prevEquipMag = (prevBonuses['\u9B54\u6CD5\u51CF\u4F24'] || 0) + defenseToReduction(prevAccessoryDefenseTotal, MAG_DEF_FULL_SCALE);
    const basePhys = clampReduction((parseFloat(prevCombat.\u7269\u7406\u51CF\u4F24) || 0) - prevEquipPhys);
    const baseMag = clampReduction((parseFloat(prevCombat.\u9B54\u6CD5\u51CF\u4F24) || 0) - prevEquipMag);

    const nextPhys = clampReduction(Math.round(basePhys + (newBonuses['\u7269\u7406\u51CF\u4F24'] || 0) + defenseToReduction(newArmorDefenseTotal, PHYS_DEF_FULL_SCALE)));
    const nextMag = clampReduction(Math.round(baseMag + (newBonuses['\u9B54\u6CD5\u51CF\u4F24'] || 0) + defenseToReduction(newAccessoryDefenseTotal, MAG_DEF_FULL_SCALE)));

    if ((parseFloat(\u4EBA\u7269?.\u6218\u6597\u5C5E\u6027?.\u7269\u7406\u51CF\u4F24) || 0) !== nextPhys) {
      patches.push({ op: 'replace', path: '/\u4EBA\u7269/\u6218\u6597\u5C5E\u6027/\u7269\u7406\u51CF\u4F24', value: nextPhys });
    }
    if ((parseFloat(\u4EBA\u7269?.\u6218\u6597\u5C5E\u6027?.\u9B54\u6CD5\u51CF\u4F24) || 0) !== nextMag) {
      patches.push({ op: 'replace', path: '/\u4EBA\u7269/\u6218\u6597\u5C5E\u6027/\u9B54\u6CD5\u51CF\u4F24', value: nextMag });
    }

    // 7. \u751F\u547D\u503C\u4E0A\u9650 & \u5F53\u524D\u751F\u547D\u503C\u6309\u6BD4\u4F8B\u7F29\u653E

    const \u7B49\u7EA7 = parseInt(\u4EBA\u7269.\u7B49\u7EA7, 10) || 1;
    const \u6700\u7EC8\u4F53\u8D28 = parseInt(nextAttrSnapshot.\u4F53\u8D28, 10) || 10;

    const newHpBonus = newBonuses['\u751F\u547D\u503C\u4E0A\u9650'] || 0;
    const newMaxHP = calcHpByMode(\u4EBA\u7269, data, newHpBonus, \u6700\u7EC8\u4F53\u8D28);

    // \u7528\u5B58\u50A8\u7684\u751F\u547D\u503C\u4E0A\u9650\u4F5C\u4E3A\u65E7\u503C（\u66F4\u53EF\u9760，\u517C\u5BB9AI\u76F4\u63A5\u8BBE\u7F6E\u7684\u60C5\u51B5）
    const oldMaxHP = Math.max(parseFloat(\u4EBA\u7269.\u751F\u547D\u503C\u4E0A\u9650) || 1, 1);

    if (oldMaxHP !== newMaxHP) {
      patches.push({ op: 'replace', path: '/\u4EBA\u7269/\u751F\u547D\u503C\u4E0A\u9650', value: newMaxHP });

      // \u5F53\u524D\u751F\u547D\u503C\u6309\u6BD4\u4F8B\u7F29\u653E
      const \u5F53\u524DHP = parseFloat(\u4EBA\u7269.\u5F53\u524D\u751F\u547D\u503C) || 0;
      const ratio = \u5F53\u524DHP / oldMaxHP;
      const newCurrentHP = Math.max(1, Math.min(newMaxHP, Math.round(ratio * newMaxHP)));
      patches.push({ op: 'replace', path: '/\u4EBA\u7269/\u5F53\u524D\u751F\u547D\u503C', value: newCurrentHP });

      log.info(`[Trang bị] Giới hạn sinh lực: ${oldMaxHP} → ${newMaxHP}, HP hiện tại: ${\u5F53\u524DHP} → ${newCurrentHP} (${Math.round(ratio * 100)}%)`);
    }

    // 8. \u6280\u80FD\u7B49\u7EA7\u52A0\u6210 (\u6309\u9636\u4F4D\u52A0\u6210\u8BE5\u9636\u4F4D\u6240\u6709\u5DF2\u88C5\u5907\u6280\u80FD，\u540C\u6B65\u66F4\u65B0\u4F24\u5BB3\u500D\u7387\u548C\u7279\u6B8A\u6548\u679C)
    const \u4EBA\u7269Data = data?.\u4EBA\u7269 || {};
    const skillTreeData = \u4EBA\u7269Data?.\u6280\u80FD\u6811 || {};
    const skillListData = skillTreeData?.\u6280\u80FD\u5217\u8868 || {};
    const allSlotSkills = { ...\u4EBA\u7269Data.\u4E3B\u52A8\u6280\u80FD\u69FD, ...\u4EBA\u7269Data.\u89C9\u9192\u6280\u80FD\u69FD };

    SKILL_TIER_KEYS.forEach(tier => {
      const prevBonus = prevBonuses[tier] || 0;
      const newBonus = newBonuses[tier] || 0;
      const diff = newBonus - prevBonus;
      if (diff === 0) return;

      // \u904D\u5386\u6240\u6709\u5DF2\u88C5\u5907\u6280\u80FD，\u5339\u914D\u9636\u4F4D\u7684\u52A0\u7B49\u7EA7
      Object.entries(allSlotSkills).forEach(([skillName, skill]) => {
        if (skill.\u9636\u4F4D !== tier) return;
        const slotType = \u4EBA\u7269Data.\u4E3B\u52A8\u6280\u80FD\u69FD?.[skillName] ? '\u4E3B\u52A8\u6280\u80FD\u69FD' : '\u89C9\u9192\u6280\u80FD\u69FD';
        const currentLv = parseInt(skill.\u6280\u80FD\u7B49\u7EA7, 10) || 1;
        const isAwakening = tier.includes('\u89C9\u9192');
        const rawLv = currentLv + diff;
        const newLv = isAwakening ? Math.min(Math.max(1, rawLv), 3) : Math.max(1, rawLv);
        if (currentLv !== newLv) {
          patches.push({
            op: 'replace',
              path: `/\u4EBA\u7269/${encodeJsonPointerToken(slotType)}/${encodeJsonPointerToken(skillName)}/\u6280\u80FD\u7B49\u7EA7`,
            value: newLv
          });

          // \u540C\u6B65\u66F4\u65B0\u4F24\u5BB3\u500D\u7387（\u4FDD\u7559\u6D6E\u52A8\u6BD4\u4F8B）
          const fullSkill = skillListData[skillName];
          if (fullSkill && skill.\u7C7B\u578B !== '\u7279\u6B8A' && skill.\u7C7B\u578B !== '\u804C\u4E1A\u7279\u6B8A') {
            const oldBase = calcSkillDamageBase({ ...fullSkill, \u5F53\u524D\u7B49\u7EA7: currentLv }, data);
            const currentDmg = skill.\u4F24\u5BB3\u500D\u7387 || 0;
            const floatRatio = (oldBase > 0 && currentDmg > 0) ? (currentDmg / oldBase) : 0.875;
            const newBase = calcSkillDamageBase({ ...fullSkill, \u5F53\u524D\u7B49\u7EA7: newLv }, data);
            const newDmg = Math.round(newBase * floatRatio / 10) * 10;
            if (currentDmg !== newDmg) {
              patches.push({
                op: 'replace',
              path: `/\u4EBA\u7269/${encodeJsonPointerToken(slotType)}/${encodeJsonPointerToken(skillName)}/\u4F24\u5BB3\u500D\u7387`,
                value: newDmg
              });
            }
          }

          // \u540C\u6B65\u66F4\u65B0\u7279\u6B8A\u6548\u679C
          if (fullSkill) {
            const newEffect = getSpecialEffectObj({ ...fullSkill, \u5F53\u524D\u7B49\u7EA7: newLv });
            patches.push({
              op: 'replace',
              path: `/\u4EBA\u7269/${encodeJsonPointerToken(slotType)}/${encodeJsonPointerToken(skillName)}/\u7279\u6B8A\u6548\u679C`,
              value: newEffect
            });
          }

          log.info(`[Cộng kỹ năng] ${skillName} (${translateStatusBarRuntimeText(tier)}): Lv.${currentLv} → Lv.${newLv} (${diff > 0 ? '+' : ''}${diff})`);
        }
      });
    });

    // 9. \u5176\u4ED6\u5C5E\u6027\u52A0\u6210\u5199\u56DE（\u516D\u7EF4、\u66B4\u51FB\u7387、\u66B4\u51FB\u4F24\u5BB3\u7B49）
    // \u6392\u9664\u5DF2\u7ECF\u5355\u72EC\u5904\u7406\u7684\u5C5E\u6027：\u751F\u547D\u503C\u4E0A\u9650、\u7269\u7406\u51CF\u4F24、\u9B54\u6CD5\u51CF\u4F24
    const excludeAttrs = ['\u751F\u547D\u503C\u4E0A\u9650', '\u7269\u7406\u51CF\u4F24', '\u9B54\u6CD5\u51CF\u4F24'];
    let nextCritRate = parseFloat(_.get(data, ['\u4EBA\u7269', '\u6218\u6597\u5C5E\u6027', '\u66B4\u51FB\u7387'])) || 0;

    Object.entries(BONUS_ATTR_MAP).forEach(([attrName, config]) => {
      if (excludeAttrs.includes(attrName)) return;

      const prevBonus = prevBonuses[attrName] || 0;
      const newBonus = newBonuses[attrName] || 0;
      const diff = newBonus - prevBonus;

      if (diff === 0) return;

      // \u83B7\u53D6\u5F53\u524D\u503C，\u51CF\u53BB\u65E7\u88C5\u5907\u52A0\u6210，\u52A0\u4E0A\u65B0\u88C5\u5907\u52A0\u6210
      const currentVal = parseFloat(_.get(data, config.path.split('/').filter(Boolean))) || config.base || 0;
      const baseVal = currentVal - prevBonus;
      const newVal = baseVal + newBonus;
      if (attrName === '\u66B4\u51FB\u7387') nextCritRate = newVal;

      patches.push({
        op: 'replace',
        path: config.path,
        value: newVal
      });

      log.info(`[Thuộc tính trang bị] ${translateStatusBarRuntimeText(attrName)}: ${currentVal} → ${newVal} (cộng trang bị ${prevBonus} → ${newBonus})`);
    });

    const nextCritThreshold = 10 - Math.min(10, Math.max(0, Math.floor(nextCritRate / 10)));
    const currentCritThreshold = parseFloat(_.get(data, ['\u4EBA\u7269', '\u6218\u6597\u5C5E\u6027', '\u66B4\u51FB\u9608\u503C']));
    if (currentCritThreshold !== nextCritThreshold) {
      patches.push({
        op: _.has(data, ['\u4EBA\u7269', '\u6218\u6597\u5C5E\u6027', '\u66B4\u51FB\u9608\u503C']) ? 'replace' : 'add',
        path: '/\u4EBA\u7269/\u6218\u6597\u5C5E\u6027/\u66B4\u51FB\u9608\u503C',
        value: nextCritThreshold
      });
      log.info(`[Thuộc tính trang bị] Ngưỡng chí mạng: ${Number.isFinite(currentCritThreshold) ? currentCritThreshold : 'chưa đặt'} → ${nextCritThreshold} (tỷ lệ chí mạng ${nextCritRate}%)`);
    }

    return patches;
  };

  /**
   * MVU\u5199\u5165\u4E32\u884C\u961F\u5217：\u907F\u514D\u5E76\u53D1 replaceMvuData \u5BFC\u81F4\u7684\u8986\u76D6
   */
  let mvuWriteQueue = Promise.resolve();

  let _mvuQueueLen = 0;
  const enqueueMvuWrite = (writeTask) => {
    _mvuQueueLen++;
    const task = mvuWriteQueue.then(() => writeTask(), () => writeTask());
    mvuWriteQueue = task.catch(() => undefined);
    // \u961F\u5217\u7A7A\u95F2\u65F6\u91CD\u7F6E\u5934\u6307\u9488，\u9632\u6B62\u957F\u94FE\u5185\u5B58\u589E\u957F
    task.finally(() => {
      _mvuQueueLen--;
      if (_mvuQueueLen <= 0) {
        _mvuQueueLen = 0;
        mvuWriteQueue = Promise.resolve();
      }
    });
    return task;
  };

  /**
   * \u5E94\u7528MVU\u53D8\u91CF\u66F4\u65B0
   * @returns {boolean} \u662F\u5426\u6210\u529F
   */
  const decodeJsonPointerToken = (token) => String(token || '').replace(/~1/g, '/').replace(/~0/g, '~');

  const splitPatchPath = (path) => {
    const rawParts = String(path || '').split('/').filter(Boolean);
    const parts = rawParts.map(decodeJsonPointerToken);
    if (!parts.length) return parts;

    // \u8FD9\u4E9B\u5BB9\u5668\u7684 key \u6765\u81EA\u7528\u6237/AI\u6587\u672C，\u53EF\u80FD\u5305\u542B "/"，\u9700\u8981\u6309“\u524D\u7F00 + key + \u56FA\u5B9A\u540E\u7F00”\u91CD\u7EC4
    for (const rule of STATUSBAR_DYNAMIC_PATCH_KEY_RULES) {
      const { prefix, suffixMin } = rule;
      if (parts.length < prefix.length + suffixMin + 1) continue;
      const isMatch = prefix.every((seg, idx) => parts[idx] === seg);
      if (!isMatch) continue;

      const keyStart = prefix.length;
      const keyEnd = parts.length - suffixMin;
      if (keyEnd <= keyStart) continue;

      const key = parts.slice(keyStart, keyEnd).join('/');
      const suffix = parts.slice(keyEnd);
      return [...prefix, key, ...suffix];
    }

    return parts;
  };

  const isStatusBarPatchValuePersisted = (actual, expected) => {
    if (expected === null || typeof expected !== 'object') return Object.is(actual, expected);
    if (Array.isArray(expected)) {
      return Array.isArray(actual)
        && expected.length === actual.length
        && expected.every((item, index) => isStatusBarPatchValuePersisted(actual[index], item));
    }
    if (!actual || typeof actual !== 'object') return false;
    return Object.entries(expected).every(([key, value]) => (
      Object.prototype.hasOwnProperty.call(actual, key)
      && isStatusBarPatchValuePersisted(actual[key], value)
    ));
  };

  const verifyStatusBarPatchWrite = (patchesForWrite) => {
    const latest = mvuState.mvu.getMvuData({ type: 'message', message_id: 'latest' });
    const statData = latest?.stat_data;
    if (!statData) return false;
    return patchesForWrite.every((patch) => {
      const pathParts = splitPatchPath(patch.path);
      if (patch.op === 'remove') return !_.has(statData, pathParts);
      if (patch.op === 'replace' || patch.op === 'add') {
        return _.has(statData, pathParts)
          && isStatusBarPatchValuePersisted(_.get(statData, pathParts), patch.value);
      }
      return true;
    });
  };

  const scheduleStatusBarRefreshAfterWrite = () => {
    try { refreshStatusBar(); } catch (e) { }
    setTimeout(() => {
      try { refreshStatusBar(); } catch (e) { }
    }, 80);
    setTimeout(() => {
      try { refreshStatusBar(); } catch (e) { }
    }, 300);
  };

  const applyMvuPatches = async (patches, { fromPreset = false } = {}) => {
    if (!Array.isArray(patches) || patches.length === 0) {
      return true;
    }

    try {
      const ok = await enqueueMvuWrite(async () => {
        // \u68C0\u67E5MVU\u662F\u5426\u53EF\u7528
        if (!mvuState.ready && !mvuState.check()) {
          showToast('error', 'Hệ thống MVU không khả dụng');
          return false;
        }
        if (!isStatusBarMvuBridgeReady()) {
          showToast('error', 'Cầu nối MVU Việt chưa sẵn sàng; thao tác đã được hủy an toàn');
          return false;
        }

        // \u83B7\u53D6\u5F53\u524DMVU\u6570\u636E
        const rawMvuData = mvuState.mvu.getMvuData({ type: 'message', message_id: 'latest' });
        const mvuData = cloneStatusBarData(rawMvuData);
        if (!mvuData || !mvuData.stat_data) {
          showToast('error', 'Không thể lấy dữ liệu trò chơi');
          return false;
        }

        // Chuẩn hóa qua một vòng Việt -> nội bộ -> Việt để xóa các nhánh key Trung
        // còn sót từ bản cache cũ. Chính sách va chạm trong helper luôn ưu tiên
        // nhánh Việt đang là nguồn chuẩn của schema.
        const preparedBase = prepareStatusBarRuntimeData(mvuData.stat_data);
        if (!preparedBase || Object.keys(preparedBase).length === 0) {
          showToast('error', 'Không thể chuẩn hóa dữ liệu MVU Việt');
          return false;
        }
        if (isHardcoreMode(preparedBase) && (fromPreset || patches.some(patch => patch.path === '/\u4EBA\u7269/RP' || patch.path === '/Nhân vật/RP'))) {
          showToast('error', 'Vui lòng mở 「Sổ Bài Định Mệnh」 để chọn mua gói bài.');
          return false;
        }
        mvuData.stat_data = restoreStatusBarRuntimeData(preparedBase);

        // Ghi về schema Việt: status bar dùng path Trung nội bộ, còn card Việt lưu key Việt.
        const patchesForWrite = patches.map(restoreStatusBarPatchForWrite);

        const shouldSyncSan = isSeaWorldView(preparedBase) &&
          patches.some(({ path }) => path === '/\u4EBA\u7269/\u5C5E\u6027/\u611F\u77E5' || path === '/Nhân vật/Thuộc tính/Cảm nhận');
        const previousForSan = shouldSyncSan ? _.cloneDeep(mvuData.stat_data) : null;
        const sanHost = shouldSyncSan ? getCore().window : null;
        const syncSan = sanHost?.__dnfEarthseaSan__ || (shouldSyncSan ? window.__dnfEarthseaSan__ : null);
        if (shouldSyncSan && typeof syncSan !== 'function') {
          throw new Error('Tính toán lý trí Địa Hải chưa sẵn sàng, hãy chắc chắn script tính toán phụ trợ đã tải');
        }

        // \u5E94\u7528patches\u5230stat_data
        patchesForWrite.forEach(patch => {
          const pathParts = splitPatchPath(patch.path);
          if (patch.op === 'replace' || patch.op === 'add') {
            _.set(mvuData.stat_data, pathParts, patch.value);
          } else if (patch.op === 'remove') {
            _.unset(mvuData.stat_data, pathParts);
          }
        });

        if (shouldSyncSan) syncSan(mvuData.stat_data, previousForSan);

        // \u4FDD\u5B58\u66F4\u6539
        await mvuState.mvu.replaceMvuData(mvuData, { type: 'message', message_id: 'latest' });
        if (shouldSyncSan) {
          Promise.resolve().then(() => sanHost?.eventSource?.emit?.('mvu_data_updated'))
            .catch(error => log.warn('Thông báo làm mới thanh trạng thái thất bại:', error));
        }
        let verified = verifyStatusBarPatchWrite(patchesForWrite);
        if (!verified) {
          await new Promise(resolve => setTimeout(resolve, 80));
          verified = verifyStatusBarPatchWrite(patchesForWrite);
        }
        if (!verified) {
          log.error('MVU đã trả về nhưng dữ liệu sau ghi không khớp patch yêu cầu', patchesForWrite);
          showToast('error', 'MVU không lưu đúng thay đổi; đã dừng để tránh cộng/trừ lặp');
          return false;
        }
        log.debug(`Cập nhật dữ liệu MVU thành công, số patch: ${patchesForWrite.length}`);
        scheduleStatusBarRefreshAfterWrite();
        return true;
      });
      return ok;
    } catch (error) {
      log.error('Áp cập nhật MVU thất bại:', error);
      showToast('error', 'Thao tác thất bại: ' + (error.message || 'Lỗi không xác định'));
      return false;
    }
  };

  // ==================== MVU\u53D8\u91CF\u6846\u67B6\u6570\u636E\u7BA1\u7406 ====================

  /**
   * \u83B7\u53D6\u6700\u65B0\u7684MVU\u6E38\u620F\u6570\u636E
   * @returns {object} - \u6E38\u620F\u6570\u636E\u5BF9\u8C61，\u65E0\u6570\u636E\u65F6\u8FD4\u56DE\u7A7A\u5BF9\u8C61
   */
  const fetchLatestMvuData = () => {
    try {
      if (mvuState.ready || mvuState.check()) {
        const mvuData = mvuState.mvu.getMvuData({ type: 'message', message_id: 'latest' });
        if (mvuData?.stat_data && Object.keys(mvuData.stat_data).length > 0) {
          return normalizeRuntimeSkillTreeTiers(prepareStatusBarRuntimeData(mvuData.stat_data));
        }
      }
    } catch (error) {
      log.error('Lấy dữ liệu MVU thất bại:', error);
    }

    return {};
  };

  window[SCRIPT_ID + "_fetchData"] = fetchLatestMvuData;
  window[SCRIPT_ID + "_refresh"] = () => refreshStatusBar();
  window[SCRIPT_ID + "_setTheme"] = (theme) => applyPanelTheme(theme);
  window[SCRIPT_ID + "_setAppearance"] = (appearance = {}) => {
    const panelEl = getPanelDocument().getElementById(`${SCRIPT_ID}-panel`);
    const appFrameEl = panelEl?.querySelector(`#${SCRIPT_ID}-app-frame`);
    const brightness = Number.isFinite(Number(appearance.brightness)) ? Number(appearance.brightness) : 1;
    const saturation = Number.isFinite(Number(appearance.saturation)) ? Number(appearance.saturation) : 1;
    if (panelEl) {
      panelEl.style.setProperty("--status-card-brightness", brightness);
      panelEl.style.setProperty("--status-card-saturation", saturation);
    }
    if (appFrameEl) {
      appFrameEl.style.setProperty("filter", `brightness(${brightness}) saturate(${saturation})`, "important");
    }
  };
  window[SCRIPT_ID + "_setState"] = (nextState) => state.setState(nextState);

  /**
   * \u6839\u636E\u7269\u54C1\u7C7B\u578B\u83B7\u53D6\u56FE\u6807 (\u5185\u8054 SVG)
   */
  const getItemIcon = (itemName, itemData) => {
    const type = itemData?.\u7C7B\u578B || '\u6D88\u8017\u54C1';
    const quality = normalizeQualityName(itemData?.\u54C1\u8D28 || '\u666E\u901A');
    const typeMap = {
      '\u6D88\u8017\u54C1': 'potion',
      '\u6750\u6599': 'material',
      '\u4EFB\u52A1\u7269\u54C1': 'quest',
      '\u552F\u4E00\u7269\u54C1': 'unique',
      '\u6742\u7269': 'box'
    };
    const typeKey = typeMap[type] || 'box';
    const iconKey = `${typeKey}_${quality}`;
    // \u5982\u679C\u627E\u4E0D\u5230\u5BF9\u5E94\u54C1\u8D28\u7684\u56FE\u6807，\u56DE\u9000\u5230\u666E\u901A\u54C1\u8D28
    if (SVG_PATHS[iconKey]) {
      return GameIcons.icon(iconKey);
    }
    return GameIcons.icon(`${typeKey}_\u666E\u901A`);
  };

  /**
   * \u6839\u636E\u88C5\u5907\u7C7B\u578B\u548C\u90E8\u4F4D\u83B7\u53D6\u56FE\u6807 (\u5185\u8054 SVG)
   */
  const getEquipTypeIcon = (type, slot) => {
    if (isSpecialEquipSlot(slot) || (slot && !isStandardEquipSlot(slot))) {
      return GameIcons.icon('special-slot');
    }
    if (type === '\u6B66\u5668') return GameIcons.icon('weapon');
    if (type === '\u9996\u9970') {
      const accIcons = {
        '\u9879\u94FE': 'necklace',
        '\u624B\u956F': 'bracelet',
        '\u6212\u6307': 'ring'
      };
      return GameIcons.icon(accIcons[slot] || 'ring');
    }
    // \u9632\u5177
    const armorIcons = {
      '\u5934\u80A9': 'shoulder',
      '\u62A4\u80A9': 'shoulder',
      '\u4E0A\u8863': 'chest',
      '\u8170\u5E26': 'belt',
      '\u4E0B\u88C5': 'legs',
      '\u978B\u5B50': 'boots'
    };
    return GameIcons.icon(armorIcons[slot] || 'chest');
  };

  /**
   * \u66F4\u65B0\u72B6\u6001\u680FUI
   * @param {object} data - MVU\u6E38\u620F\u6570\u636E
   */
  const updateStatusBarUI = (data) => {
    if (!data) return;
    const { $ } = getCore();
    const $panel = $(`#${SCRIPT_ID}-panel`);

    log.debug('Cập nhật UI thanh trạng thái, dữ liệu:', data);

    // ===== \u4EBA\u7269\u57FA\u7840\u4FE1\u606F =====
    const \u4EBA\u7269 = data.\u4EBA\u7269 || {};
    const \u5C5E\u6027 = \u4EBA\u7269.\u5C5E\u6027 || {};
    const \u6218\u6597\u5C5E\u6027 = \u4EBA\u7269.\u6218\u6597\u5C5E\u6027 || {};
    const \u72B6\u6001\u6548\u679C = \u4EBA\u7269.\u72B6\u6001\u6548\u679C || {};
    const \u88C5\u5907\u5217\u8868 = \u4EBA\u7269.\u88C5\u5907\u5217\u8868 || {};
    const \u80CC\u5305 = \u4EBA\u7269.\u80CC\u5305 || {};
    const \u4E16\u754C\u4FE1\u606F = data.\u4E16\u754C\u4FE1\u606F || {};
    const \u79CD\u65CF\u68CB\u5B50\u6536\u85CF = data.\u79CD\u65CF\u68CB\u5B50\u6536\u85CF || {};
    const isDaMing = isDaMingWorldView(data);
    const isScenarioLedger = isScenarioLedgerWorldView(data);
    const shouldHideRaceChess = shouldHideRaceChessForWorldView(data);

    // ===== \u4E16\u754C\u4FE1\u606F =====
    const \u65F6\u95F4 = \u4E16\u754C\u4FE1\u606F.\u65F6\u95F4 || '';
    const \u4F4D\u7F6E = \u4E16\u754C\u4FE1\u606F.\u4F4D\u7F6E || {};

    $panel.find('.world-time').text(translateStatusBarRuntimeText(\u65F6\u95F4));

    // \u73B0\u5B9E\u5730\u70B9\u4E0E\u60CA\u609A\u4E50\u56ED\u865A\u62DF\u5730\u70B9\u5206\u5C42\u663E\u793A
    const \u573A\u6240 = \u4F4D\u7F6E.\u573A\u6240 || '';
    const \u533A\u57DF = \u4F4D\u7F6E.\u533A\u57DF || '';
    const \u5927\u9646 = \u4F4D\u7F6E.\u5927\u9646 || '';
    const \u60CA\u609A\u4E50\u56ED\u4F4D\u7F6E = \u4F4D\u7F6E.\u60CA\u609A\u4E50\u56ED || {};
    const \u60CA\u609A\u4E50\u56ED\u767B\u5F55\u4E2D = Boolean(\u60CA\u609A\u4E50\u56ED\u4F4D\u7F6E.\u767B\u5F55\u4E2D);
    const \u73B0\u5B9E\u4F4D\u7F6E\u663E\u793A = \u573A\u6240 || \u533A\u57DF || \u5927\u9646 || '';
    const \u6E38\u620F\u4F4D\u7F6E\u663E\u793A = \u60CA\u609A\u4E50\u56ED\u4F4D\u7F6E.\u573A\u6240 || \u60CA\u609A\u4E50\u56ED\u4F4D\u7F6E.\u533A\u57DF || 'Kinh Tủng Lạc Viên';
    const \u4F4D\u7F6E\u663E\u793A = \u60CA\u609A\u4E50\u56ED\u767B\u5F55\u4E2D ? \u6E38\u620F\u4F4D\u7F6E\u663E\u793A : \u73B0\u5B9E\u4F4D\u7F6E\u663E\u793A;
    const \u73B0\u5B9E\u4F4D\u7F6E\u5B8C\u6574 = [\u5927\u9646, \u533A\u57DF, \u573A\u6240].filter(Boolean).join(' > ');
    const \u6E38\u620F\u4F4D\u7F6E\u5B8C\u6574 = ['Kinh Tủng Lạc Viên', \u60CA\u609A\u4E50\u56ED\u4F4D\u7F6E.\u533A\u57DF, \u60CA\u609A\u4E50\u56ED\u4F4D\u7F6E.\u573A\u6240].filter(Boolean).map(translateStatusBarRuntimeText).join(' > ');
    const \u4F4D\u7F6E\u5B8C\u6574 = \u60CA\u609A\u4E50\u56ED\u767B\u5F55\u4E2D ? `Hiện thực: ${translateStatusBarRuntimeText(\u73B0\u5B9E\u4F4D\u7F6E\u5B8C\u6574)} | Trò chơi: ${\u6E38\u620F\u4F4D\u7F6E\u5B8C\u6574}` : translateStatusBarRuntimeText(\u73B0\u5B9E\u4F4D\u7F6E\u5B8C\u6574);
    $panel.find('.world-location').text(translateStatusBarRuntimeText(\u4F4D\u7F6E\u663E\u793A)).attr('title', \u4F4D\u7F6E\u5B8C\u6574);

    // \u89D2\u8272\u540D\u79F0
    const \u89D2\u8272\u540D\u79F0 = \u4EBA\u7269.\u540D\u79F0 || 'Nhà mạo hiểm';
    $panel.find('.char-details h1').text(translateStatusBarRuntimeText(\u89D2\u8272\u540D\u79F0));

    // \u89D2\u8272\u5934\u50CF
    const \u73A9\u5BB6\u5934\u50CF = (() => { try { return localStorage.getItem('rpg_player_avatar'); } catch (e) { return ''; } })();
    if (\u73A9\u5BB6\u5934\u50CF) {
      const $avatar = $panel.find('.avatar');
      $avatar.find('.avatar-placeholder').remove();
      if ($avatar.find('img').length) {
        $avatar.find('img').attr('src', \u73A9\u5BB6\u5934\u50CF);
      } else {
        $avatar.append(`<img src="${\u73A9\u5BB6\u5934\u50CF}" alt="Ảnh đại diện">`);
      }
    }

    // \u804C\u4E1A\u548C\u7B49\u7EA7\u6807\u7B7E
    const level = \u4EBA\u7269.\u7B49\u7EA7 || 1;
    const \u804C\u4E1A = \u4EBA\u7269.\u804C\u4E1A || 'Nhà mạo hiểm';
    const \u79CD\u65CF = \u4EBA\u7269.\u79CD\u65CF || '';
    const raceStr = \u79CD\u65CF ? ` · ${\u79CD\u65CF}` : '';
    $panel.find('.char-details .class-tag span').text(`LV.${level} ${translateStatusBarRuntimeText(\u804C\u4E1A)}${translateStatusBarRuntimeText(raceStr)}`);
    $panel.find('.level-badge').text(level);

    // ===== \u6839\u636E\u804C\u4E1A\u66F4\u65B0\u9876\u90E8\u80CC\u666F\u56FE\u7247（\u5E26\u7F13\u5B58） =====
    if (\u804C\u4E1A !== _cachedClassName) {
      const bgUrl = getClassBackgroundUrl(\u804C\u4E1A);
      $panel.find('header').css('background-image', `url('${bgUrl}')`);
      _cachedClassName = \u804C\u4E1A;
      log.debug('Đã cập nhật nền nghề:', \u804C\u4E1A, bgUrl);
    }

    // \u79CD\u65CF\u68CB\u5B50\u6536\u96C6 - \u4ECE\u79CD\u65CF\u68CB\u5B50\u6536\u85CF\u5BF9\u8C61\u8BA1\u7B97\u5DF2\u6536\u96C6\u6570\u91CF
    const \u5DF2\u6536\u96C6\u68CB\u5B50 = Object.keys(\u79CD\u65CF\u68CB\u5B50\u6536\u85CF).filter(k => \u79CD\u65CF\u68CB\u5B50\u6536\u85CF[k] === true).length;
    const \u603B\u68CB\u5B50 = 16;
    const piecePercent = Math.min(100, (\u5DF2\u6536\u96C6\u68CB\u5B50 / \u603B\u68CB\u5B50) * 100);
    $panel.find('.collection-badge').toggle(!shouldHideRaceChess);
    if (shouldHideRaceChess) {
      $panel.find('.race-chess-popup').remove();
    }
    $panel.find('.pill-text').text(`${\u5DF2\u6536\u96C6\u68CB\u5B50}/${\u603B\u68CB\u5B50}`);
    $panel.find('.pill-fill').css('width', piecePercent + '%');

    // ===== \u672B\u65E5\u65F6\u949F（\u5927\u660E\u5FD7\u5F02） =====
    const $doom = $panel.find('.doom-clock-badge');
    $doom.toggle(isDaMing);
    if (!isDaMing) {
      $panel.find('.doom-clock-popup').remove();
    } else {
      const \u672B\u65E5\u65F6\u949F = data.\u672B\u65E5\u65F6\u949F || {};
      const doomPoints = Math.max(0, Math.min(1000, parseInt(\u672B\u65E5\u65F6\u949F.\u5F53\u524D\u70B9\u6570, 10) || 0));
      // \u5E73\u65F6\u4E0E\u9762\u677F\u540C\u8272(#2D3436)，\u4E34\u8FD1\u52AB\u6EE1\u624D\u67D3\u8D6D/\u6731\u4EE5\u793A\u8B66
      const doomColor = doomPoints >= 800 ? '#c0392b' : (doomPoints >= 500 ? '#b8860b' : '#2D3436');
      const \u7F34\u6E05 = \u672B\u65E5\u65F6\u949F.\u7F34\u6E05 || {};
      const killed = ['\u5C81\u8FDC', '\u8352', '\u5353\u7167', '\u6F58\u5357\u541B', '\u767E\u91CC\u6E0A'].filter(n => \u7F34\u6E05[n] === true).length;
      const \u72B6\u6001 = \u672B\u65E5\u65F6\u949F.\u72B6\u6001 || '\u915D\u917F\u4E2D';
      $doom.find('.doom-face').css('stroke', doomColor).css('fill', doomColor);
      $doom.find('.doom-text').text(`${doomPoints}/1000`).css('color', doomColor);
      const doomStatusTitle = \u72B6\u6001 === '\u5B8C\u6574\u4F53\u964D\u4E34' ? 'Hoàn chỉnh giáng thế'
        : (\u72B6\u6001 === '\u4E0D\u5B8C\u6574\u4F53\u964D\u4E34' ? 'Khuyết thiếu giáng thế' : 'Đang ủ thành');
      $doom.attr('title', `Đồng hồ tận thế ${doomPoints}/1000 · ${doomStatusTitle} · đã tru diệt Lục Sinh Ngũ Thế ${killed}/5`);
    }

    // ===== Quyển hành động phụ bản =====
    const $scenarioBadge = $panel.find('.scenario-scroll-badge');
    $scenarioBadge.toggle(isScenarioLedger);
    $scenarioBadge.toggleClass('sea-scroll-badge', isScenarioLedger && isSeaWorldView(data));
    $scenarioBadge.find('.scenario-scroll-icon').attr('class', `${isSeaWorldView(data) ? 'ri-compass-3-line' : 'ri-file-list-3-line'} scenario-scroll-icon`);
    if (!isScenarioLedger) {
      $panel.find('.scenario-ledger-popup').remove();
    } else {
      const kinds = getScenarioLedgerKinds(data);
      const catalogStates = kinds.map(kind => readScenarioCatalogState(data, SCENARIO_CATALOGS[kind]));
      const completed = catalogStates.reduce((sum, state) => sum + state.completed.length, 0);
      const total = kinds.reduce((sum, kind) => sum + SCENARIO_CATALOGS[kind].entries.length, 0);
      const paused = catalogStates.filter(state => state.paused).flatMap(state => state.running);
      const active = catalogStates.filter(state => !state.paused).flatMap(state => state.running);
      $scenarioBadge.find('.scenario-scroll-count').text(`${completed}/${total}`);
      $scenarioBadge.attr('title', `Quyển hành động phụ bản${active.length ? ` · Đang tiến hành: ${formatScenarioNameList(active)}` : ''}${paused.length ? ` · Đã tạm dừng: ${formatScenarioNameList(paused)}` : ''} · Đã hoàn thành ${completed}/${total}`);
      $scenarioBadge.toggleClass('has-running', active.length > 0);
      $scenarioBadge.toggleClass('has-paused', paused.length > 0 && !active.length);
    }

    // ===== \u751F\u547D\u503C =====
    const \u5F53\u524DHP = \u4EBA\u7269.\u5F53\u524D\u751F\u547D\u503C || 0;
    const \u6700\u5927HP = \u4EBA\u7269.\u751F\u547D\u503C\u4E0A\u9650 || 1;
    const \u4E34\u65F6HP = \u4EBA\u7269.\u4E34\u65F6\u751F\u547D\u503C || 0;
    const hpPercent = Math.min(100, Math.max(0, (\u5F53\u524DHP / \u6700\u5927HP) * 100));
    $panel.find('#hp-bar').css('width', hpPercent + '%');
    $panel.find('#hp-current').text(\u5F53\u524DHP);
    $panel.find('.hp-max').text('/ ' + \u6700\u5927HP);

    // \u4E34\u65F6\u751F\u547D\u503C：\u62A4\u76FE\u6761 + \u62EC\u53F7\u6570\u5B57
    if (\u4E34\u65F6HP > 0) {
      const shieldPercent = Math.min(100 - hpPercent, (\u4E34\u65F6HP / \u6700\u5927HP) * 100);
      $panel.find('#hp-shield-bar').css({ width: shieldPercent + '%', left: hpPercent + '%' }).show();
      $panel.find('#hp-temp').text(`(+${\u4E34\u65F6HP})`).show();
      $panel.find('.hp-bar-bg').addClass('has-shield');
    } else {
      $panel.find('#hp-shield-bar').hide();
      $panel.find('#hp-temp').hide();
      $panel.find('.hp-bar-bg').removeClass('has-shield');
    }

    // ===== \u62A4\u7532\u7B49\u7EA7 =====
    const AC = \u4EBA\u7269.AC || 10;
    $panel.find('#armor-val').text(AC);

    // ===== Kinh nghiệm =====
    const \u7ECF\u9A8C\u7B49\u7EA7 = Math.max(1, Math.floor(Number(\u4EBA\u7269.\u7B49\u7EA7) || 1));
    const \u672C\u7EA7\u51C0\u9700 = Math.floor(100 * Math.pow(\u7ECF\u9A8C\u7B49\u7EA7, 1.5));
    const _calcTh = (lv) => { let t = 0; for (let L = 1; L < lv; L++) t += Math.floor(100 * Math.pow(L, 1.5)); return t; };
    const \u672C\u7EA7\u51C0\u6709 = (\u4EBA\u7269.\u672C\u7EA7\u7ECF\u9A8C !== undefined && \u4EBA\u7269.\u672C\u7EA7\u7ECF\u9A8C !== null && Number.isFinite(Number(\u4EBA\u7269.\u672C\u7EA7\u7ECF\u9A8C)))
      ? Math.max(0, Math.floor(Number(\u4EBA\u7269.\u672C\u7EA7\u7ECF\u9A8C)))
      : Math.max(0, (Number(\u4EBA\u7269.\u5F53\u524D\u603B\u7ECF\u9A8C) || 0) - _calcTh(\u7ECF\u9A8C\u7B49\u7EA7));
    const expPercent = \u672C\u7EA7\u51C0\u9700 > 0 ? Math.min(100, Math.max(0, (\u672C\u7EA7\u51C0\u6709 / \u672C\u7EA7\u51C0\u9700) * 100)) : 0;
    $panel.find('#exp-val').text(`${\u672C\u7EA7\u51C0\u6709} / ${\u672C\u7EA7\u51C0\u9700}`);
    $panel.find('#exp-bar').css('width', expPercent + '%');

    // ===== \u6218\u6597\u5C5E\u6027\u5361\u7247 =====
    // \u4ECE\u88C5\u5907\u5217\u8868\u4E2D\u6309\u90E8\u4F4D\u67E5\u627E\u5DF2\u7A7F\u6234\u88C5\u5907（\u4F9B\u88C5\u5907\u680F\u663E\u793A\u7528）
    const \u4E3B\u624B\u6B66\u5668 = findEquippedItemBySlot(\u88C5\u5907\u5217\u8868, '\u4E3B\u624B');
    const \u526F\u624B\u88C5\u5907 = findEquippedItemBySlot(\u88C5\u5907\u5217\u8868, '\u526F\u624B');
    const \u7279\u6B8A\u88C5\u5907 = findEquippedSpecialItem(\u88C5\u5907\u5217\u8868);
    const offhandRule = getOffhandRuleState(\u4EBA\u7269);

    // \u653B\u51FB\u529B - \u4ECE\u6218\u6597\u5C5E\u6027.\u6B66\u5668\u9762\u677F\u8BFB\u53D6（\u8F85\u52A9\u8BA1\u7B97\u811A\u672C\u81EA\u52A8\u751F\u6210，\u542B\u6CF0\u5766\u4E4B\u63E1\u5408\u5E76）
    // \u56FA\u5B9A\u4F24\u5BB3\u5DF2\u7531\u5199\u5165\u4FA7\u5408\u5E76\u4E86\u6B66\u5668\u56FA\u4F24+\u5C5E\u6027\u8C03\u6574\u503C\u56FA\u4F24
    const rawWeaponPanel = \u6218\u6597\u5C5E\u6027.\u6B66\u5668\u9762\u677F;
    const fallbackWeaponPanel = (() => {
      const unarmed = calcUnarmedBase(\u4EBA\u7269?.\u7B49\u7EA7, data);
      return {
        \u4F24\u5BB3\u9AB0: unarmed.\u4F24\u5BB3\u9AB0,
        \u7B49\u7EA7\u7CFB\u6570: unarmed.\u7B49\u7EA7\u7CFB\u6570,
        \u56FA\u5B9A\u4F24\u5BB3: unarmed.\u56FA\u5B9A\u4F24\u5BB3 + calcAttrFixedDmg(\u5C5E\u6027, \u4EBA\u7269?.\u7B49\u7EA7, data)
      };
    })();
    const \u6B66\u5668\u9762\u677F = (rawWeaponPanel && rawWeaponPanel.\u4F24\u5BB3\u9AB0) ? rawWeaponPanel : fallbackWeaponPanel;
    let atkDice = \u6B66\u5668\u9762\u677F.\u4F24\u5BB3\u9AB0 || '1d4';
    let atkSub = '';
    if (\u6B66\u5668\u9762\u677F && \u6B66\u5668\u9762\u677F.\u4F24\u5BB3\u9AB0) {
      const \u4F24\u5BB3\u9AB0 = \u6B66\u5668\u9762\u677F.\u4F24\u5BB3\u9AB0;
      const \u7B49\u7EA7\u7CFB\u6570 = \u6B66\u5668\u9762\u677F.\u7B49\u7EA7\u7CFB\u6570 || 1;
      const \u56FA\u5B9A\u4F24\u5BB3 = \u6B66\u5668\u9762\u677F.\u56FA\u5B9A\u4F24\u5BB3 || 0;
      atkDice = \u4F24\u5BB3\u9AB0;
      const diceMatch = \u4F24\u5BB3\u9AB0.match(/(\d+)d(\d+)/);
      let expectedDmg = \u56FA\u5B9A\u4F24\u5BB3;
      if (diceMatch) {
        const diceCount = parseInt(diceMatch[1]);
        const diceFaces = parseInt(diceMatch[2]);
        expectedDmg = \u7B49\u7EA7\u7CFB\u6570 * diceCount * (diceFaces + 1) / 2 + \u56FA\u5B9A\u4F24\u5BB3;
      }
      atkSub = `AVG ${\u7B49\u7EA7\u7CFB\u6570}×${\u4F24\u5BB3\u9AB0}+${\u56FA\u5B9A\u4F24\u5BB3}≈${expectedDmg.toFixed(0)}`;
    }
    $panel.find('#atk-val').text(atkDice);
    $panel.find('.p-stat-card.atk .p-stat-sub').text(atkSub);

    // \u7269\u7406\u51CF\u4F24 = \u57FA\u7840\u51CF\u4F24 + \u88C5\u5907\u8BCD\u6761\u51CF\u4F24 + \u9632\u5177\u9632\u5FA1\u529B\u6298\u7B97\u51CF\u4F24
    const equipBonuses = collectAllEquipBonuses(\u88C5\u5907\u5217\u8868);
    let \u9632\u5177\u9632\u5FA1\u529B = 0;
    Object.values(\u88C5\u5907\u5217\u8868).forEach(item => {
      if (!item || item.\u7C7B\u578B !== '\u9632\u5177' || isEquipStored(item) || isSpecialEquippedItem(item)) return;
      // \u4E0E「\u8F85\u52A9\u8BA1\u7B97\u811A\u672C.js」\u4E00\u81F4：\u5B9E\u65F6\u6309\u516C\u5F0F\u91CD\u7B97\u9632\u5177\u9632\u5FA1\u529B
      \u9632\u5177\u9632\u5FA1\u529B += calcArmorDefense(item, item.\u90E8\u4F4D);
    });
    const \u7269\u7406\u88C5\u5907\u8D21\u732E = (equipBonuses['\u7269\u7406\u51CF\u4F24'] || 0) + defenseToReduction(\u9632\u5177\u9632\u5FA1\u529B, PHYS_DEF_FULL_SCALE);
    const \u7269\u7406\u57FA\u7840\u51CF\u4F24 = clampReduction((parseFloat(\u6218\u6597\u5C5E\u6027.\u7269\u7406\u51CF\u4F24) || 0) - \u7269\u7406\u88C5\u5907\u8D21\u732E);
    const \u7269\u7406\u51CF\u4F24 = clampReduction(Math.round(\u7269\u7406\u57FA\u7840\u51CF\u4F24 + \u7269\u7406\u88C5\u5907\u8D21\u732E));
    $panel.find('.p-stat-card.phy .p-stat-value').text(\u7269\u7406\u51CF\u4F24 + '%');
    $panel.find('.p-stat-card.phy .p-stat-sub').text(`DEF ${\u9632\u5177\u9632\u5FA1\u529B}`);

    // \u9B54\u6CD5\u51CF\u4F24 = \u57FA\u7840\u51CF\u4F24 + \u88C5\u5907\u8BCD\u6761\u51CF\u4F24 + \u9996\u9970\u9632\u5FA1\u529B\u6298\u7B97\u51CF\u4F24
    let \u9996\u9970\u9632\u5FA1\u529B = 0;
    Object.values(\u88C5\u5907\u5217\u8868).forEach(item => {
      if (!item || item.\u7C7B\u578B !== '\u9996\u9970' || isEquipStored(item) || isSpecialEquippedItem(item)) return;
      // \u4E0E「\u8F85\u52A9\u8BA1\u7B97\u811A\u672C.js」\u4E00\u81F4：\u5B9E\u65F6\u6309\u516C\u5F0F\u91CD\u7B97\u9996\u9970\u9632\u5FA1\u529B
      \u9996\u9970\u9632\u5FA1\u529B += calcAccessoryDefense(item, item.\u90E8\u4F4D);
    });
    const \u9B54\u6CD5\u88C5\u5907\u8D21\u732E = (equipBonuses['\u9B54\u6CD5\u51CF\u4F24'] || 0) + defenseToReduction(\u9996\u9970\u9632\u5FA1\u529B, MAG_DEF_FULL_SCALE);
    const \u9B54\u6CD5\u57FA\u7840\u51CF\u4F24 = clampReduction((parseFloat(\u6218\u6597\u5C5E\u6027.\u9B54\u6CD5\u51CF\u4F24) || 0) - \u9B54\u6CD5\u88C5\u5907\u8D21\u732E);
    const \u9B54\u6CD5\u51CF\u4F24 = clampReduction(Math.round(\u9B54\u6CD5\u57FA\u7840\u51CF\u4F24 + \u9B54\u6CD5\u88C5\u5907\u8D21\u732E));
    $panel.find('.p-stat-card.mag .p-stat-value').text(\u9B54\u6CD5\u51CF\u4F24 + '%');
    $panel.find('.p-stat-card.mag .p-stat-sub').text(`M.DEF ${\u9996\u9970\u9632\u5FA1\u529B}`);

    // ===== \u653B\u51FB\u6B21\u6570\u4E0E\u66B4\u51FB\u5C5E\u6027 =====
    // \u653B\u51FB\u6B21\u6570\u4F18\u5148\u8BFB\u53D6\u8F85\u52A9\u8BA1\u7B97\u811A\u672C\u540C\u6B65\u7684\u53EA\u8BFB\u52A8\u4F5C\u8D44\u6E90；\u65E7\u5B58\u6863\u5C1A\u672A\u540C\u6B65\u65F6\u6309\u7B49\u7EA7\u89C4\u5219\u515C\u5E95。
    const \u52A8\u4F5C\u8D44\u6E90 = \u6218\u6597\u5C5E\u6027.\u6BCF\u56DE\u5408\u52A8\u4F5C\u8D44\u6E90 || {};
    const \u5DF2\u540C\u6B65\u653B\u51FB\u6B21\u6570 = Number(\u52A8\u4F5C\u8D44\u6E90.\u653B\u51FB\u6B21\u6570);
    const \u7B49\u7EA7\u653B\u51FB\u6B21\u6570 = level >= 50 ? 3 : (level >= 20 ? 2 : 1);
    const \u653B\u51FB\u6B21\u6570 = Number.isFinite(\u5DF2\u540C\u6B65\u653B\u51FB\u6B21\u6570) && \u5DF2\u540C\u6B65\u653B\u51FB\u6B21\u6570 >= 1
      ? Math.floor(\u5DF2\u540C\u6B65\u653B\u51FB\u6B21\u6570)
      : \u7B49\u7EA7\u653B\u51FB\u6B21\u6570;

    // buildEquipRecalcPatches \u5DF2\u5C06\u88C5\u5907\u8BCD\u6761\u5199\u5165\u6218\u6597\u5C5E\u6027，\u8FD9\u91CC\u76F4\u63A5\u663E\u793A\u6700\u7EC8\u503C，\u907F\u514D\u91CD\u590D\u53E0\u52A0
    const \u66B4\u51FB\u7387 = Math.min(100, parseFloat(\u6218\u6597\u5C5E\u6027.\u66B4\u51FB\u7387) || 0);
    const \u66B4\u51FB\u4F24\u5BB3 = Math.round((parseFloat(\u6218\u6597\u5C5E\u6027.\u66B4\u51FB\u4F24\u5BB3) || 1.5) * 100) / 100;
    const \u66B4\u51FB\u9608\u503C = 10 - Math.min(10, Math.max(0, Math.floor(\u66B4\u51FB\u7387 / 10)));

    const $critCards = $panel.find('.crit-stats-row .cs-card');
    $critCards.eq(0).find('.cs-value').html(\u653B\u51FB\u6B21\u6570 + '<small style="color:#2D3436;">lần</small>');
    $critCards.eq(1).find('.cs-value').html(\u66B4\u51FB\u4F24\u5BB3 + '<small style="color:#2D3436;">x</small>');
    $critCards.eq(2).find('.cs-threshold-main').text(\u66B4\u51FB\u9608\u503C);
    $critCards.eq(2).find('.cs-rate-value').text(\u66B4\u51FB\u7387 + '%');

    // ===== \u516D\u7EF4\u5C5E\u6027 (\u5DF2\u5305\u542B\u88C5\u5907\u52A0\u6210) =====
    const attrNames = ['\u529B\u91CF', '\u654F\u6377', '\u4F53\u8D28', '\u667A\u529B', '\u611F\u77E5', '\u9B45\u529B'];
    const $attrCards = $panel.find('.compact-attr-grid .c-attr-card');
    const \u5C5E\u6027\u70B9 = \u5C5E\u6027.\u5C5E\u6027\u70B9 || 0;

    attrNames.forEach((name, i) => {
      const total = \u5C5E\u6027[name] || 10; // \u5C5E\u6027\u503C\u5DF2\u5305\u542B\u88C5\u5907\u52A0\u6210
      const bonus = equipBonuses[name] || 0;
      const base = total - bonus; // \u53CD\u63A8\u57FA\u7840\u503C\u7528\u4E8E\u52A0\u70B9
      const $card = $attrCards.eq(i);
      $card.find('.c-attr-mod').text(total);
      $card.attr('data-attr', name);
      $card.data('attr', name);
      // \u540C\u6B65\u5199\u5165 attr \u4E0E jQuery data，\u907F\u514D .data() \u7F13\u5B58\u65E7\u503C\u5BFC\u81F4\u8FDE\u7EED\u52A0\u70B9\u5931\u6548
      $card.attr('data-base', base);
      $card.data('base', base);
    });

    // \u5C5E\u6027\u70B9
    $panel.find('#attr-points').text(\u5C5E\u6027\u70B9);
    const $addBtn = $panel.find('#attr-points-add-btn');
    if (\u5C5E\u6027\u70B9 > 0) {
      $addBtn.show();
    } else {
      $addBtn.hide();
      $panel.find('.compact-attr-grid').removeClass('allocating');
    }

    // RP\u70B9\u6570
    const rpPoints = parseInt(\u4EBA\u7269.RP) || 0;
    $panel.find('#rp-points').text(rpPoints);

    // ===== \u7279\u8D28 =====
    // \u7279\u8D28\u5DF2\u79FB\u81F3\u72EC\u7ACB\u9875\u9762，\u6B64\u5904\u53EA\u6E32\u67D3\u6458\u8981
    updateTraitsSummary(data);

    // ===== \u72B6\u6001\u6548\u679C =====
    // ===== \u72B6\u6001\u6548\u679C (\u9876\u90E8\u56FE\u6807\u680F) =====
    const $buffContainer = $panel.find('.buff-bar-container');
    $buffContainer.empty();

    if (Object.keys(\u72B6\u6001\u6548\u679C).length > 0) {
      Object.entries(\u72B6\u6001\u6548\u679C).forEach(([name, effect]) => {
        const isDebuff = effect.\u7C7B\u578B === 'DEBUFF';

        // \u5206\u914D\u56FE\u6807 (\u6839\u636E\u540D\u79F0\u7B80\u5355\u6620\u5C04，\u65E0\u5339\u914D\u5219\u7528\u9ED8\u8BA4)
        let iconClass = isDebuff ? 'ri-skull-line' : 'ri-sparkling-fill';
        const statusNameForIcon = translateStatusBarRuntimeText(String(name || ''));
        if (name.includes('\u52A0\u901F') || statusNameForIcon.includes('Tăng tốc')) iconClass = 'ri-speed-line';
        if (name.includes('\u5F3A\u58EE') || name.includes('\u529B\u91CF') || statusNameForIcon.includes('Cường tráng') || statusNameForIcon.includes('Sức mạnh')) iconClass = 'ri-muscle-line';
        if (name.includes('\u62A4\u76FE') || name.includes('\u9632\u5FA1') || statusNameForIcon.includes('Khiên') || statusNameForIcon.includes('Phòng ngự')) iconClass = 'ri-shield-check-line';
        if (name.includes('\u6CBB\u7597') || name.includes('\u6062\u590D') || statusNameForIcon.includes('Trị liệu') || statusNameForIcon.includes('Hồi phục')) iconClass = 'ri-heart-add-line';
        if (name.includes('\u6F5C\u884C') || statusNameForIcon.includes('Lẩn trốn') || statusNameForIcon.includes('Ẩn nấp')) iconClass = 'ri-eye-off-line';
        if (name.includes('\u6D41\u8840') || statusNameForIcon.includes('Chảy máu')) iconClass = 'ri-drop-line';
        if (name.includes('\u4E2D\u6BD2') || statusNameForIcon.includes('Trúng độc')) iconClass = 'ri-flask-line';
        if (name.includes('\u81F4\u76F2') || statusNameForIcon.includes('Mù')) iconClass = 'ri-eye-close-line';

        const duration = effect.\u6301\u7EED\u65F6\u95F4 || '∞';
        const specialEffect = effect.\u7279\u6B8A\u5F71\u54CD || '';
        const typeClass = isDebuff ? 'is-debuff' : 'is-buff';
        const durationDisplay = translateStatusBarRuntimeText(String(duration));
        const shortDuration = duration === '\u6C38\u4E45' || durationDisplay === 'Vĩnh viễn'
          ? '∞'
          : durationDisplay.replace('\u56DE\u5408', 't').replace('hiệp', 't');
        const specialEffectDisplay = translateStatusBarRuntimeText(String(specialEffect || ''));

        // \u751F\u6210\u56FE\u6807\u9879，\u5305\u542B Tooltip
        $buffContainer.append(`
          <div class="buff-icon-item ${typeClass}">
            <i class="${iconClass}"></i>
            <div class="buff-duration-badge">${shortDuration}</div>
            <div class="buff-tooltip">
              <span class="buff-tooltip-name">${statusNameForIcon}</span>
              <span class="buff-tooltip-desc">${specialEffectDisplay}</span>
            </div>
          </div>
        `);
      });
    } else {
      // \u7A7A\u72B6\u6001\u5360\u4F4D (\u53EF\u9009，\u6216\u4EC0\u4E48\u90FD\u4E0D\u663E\u793A)
      // $buffContainer.append('<div style="color: var(--text-sub); font-size: 0.7rem; padding: 5px;">\u6682\u65E0\u72B6\u6001</div>');
    }

    // ===== \u88C5\u5907\u680F =====
    // \u8F85\u52A9\u51FD\u6570：\u6839\u636E\u54C1\u8D28\u8BBE\u7F6E\u88C5\u5907\u540D\u79F0\u989C\u8272
    const setEquipLabelWithQuality = ($slot, name, quality) => {
      const $label = $slot.find('.slot-label');
      const color = getQualityColor(quality);
      $label.removeClass('slot-empty');

      // \u795E\u8BDD\u54C1\u8D28\u4F7F\u7528\u6E10\u53D8\u8272，\u9700\u8981\u7279\u6B8A\u5904\u7406
      if (quality === '\u795E\u8BDD') {
        $label.html(`<span class="myth-gradient-text">${name}</span>`);
      } else {
        $label.html(`<span style="color: ${color}; font-weight: 600;">${name}</span>`);
      }
    };

    // \u8F85\u52A9\u51FD\u6570：\u8BBE\u7F6E\u7A7A\u69FD\u4F4D\u6837\u5F0F
    const setEmptySlotLabel = ($slot, slotName) => {
      const $label = $slot.find('.slot-label');
      $label.addClass('slot-empty').text(`${translateStatusBarRuntimeText(slotName)} (trống)`);
    };

    // \u6B66\u5668
    const $weaponSlot = $panel.find('.pos-weapon');
    if (\u4E3B\u624B\u6B66\u5668 && \u4E3B\u624B\u6B66\u5668.\u540D\u79F0) {
      setEquipLabelWithQuality($weaponSlot, \u4E3B\u624B\u6B66\u5668.\u540D\u79F0, \u4E3B\u624B\u6B66\u5668.\u54C1\u8D28 || '\u666E\u901A');
    } else {
      setEmptySlotLabel($weaponSlot, '\u6B66\u5668');
    }

    // \u526F\u624B\u88C5\u5907（\u6CF0\u5766\u4E4B\u63E1 / \u53CC\u6781\u6B66\u88C5）
    const $offhandSlot = $panel.find('.pos-offhand');
    if (offhandRule.canUseOffhandWeapon || offhandRule.canUseOffhandShield) {
      $offhandSlot.show();
      if (\u526F\u624B\u88C5\u5907 && \u526F\u624B\u88C5\u5907.\u540D\u79F0) {
        setEquipLabelWithQuality($offhandSlot, \u526F\u624B\u88C5\u5907.\u540D\u79F0, \u526F\u624B\u88C5\u5907.\u54C1\u8D28 || '\u666E\u901A');
      } else {
        setEmptySlotLabel($offhandSlot, '\u526F\u624B');
      }
    } else {
      $offhandSlot.hide();
    }

    // \u9632\u5177 + \u9996\u9970 — \u4ECE\u88C5\u5907\u5217\u8868\u6309\u90E8\u4F4D\u67E5\u627E
    const armorSlots = {
      '\u62A4\u80A9': '.pos-shoulder',
      '\u4E0A\u8863': '.pos-top',
      '\u8170\u5E26': '.pos-belt',
      '\u4E0B\u88C5': '.pos-bottom',
      '\u978B\u5B50': '.pos-shoes'
    };
    Object.entries(armorSlots).forEach(([slotName, selector]) => {
      const item = Object.values(\u88C5\u5907\u5217\u8868).find(e => e && e.\u90E8\u4F4D === slotName && isEquipEquipped(e));
      const $slot = $panel.find(selector);

      if (item && item.\u540D\u79F0) {
        setEquipLabelWithQuality($slot, item.\u540D\u79F0, item.\u54C1\u8D28 || '\u666E\u901A');
      } else {
        setEmptySlotLabel($slot, slotName);
      }
    });

    // \u9996\u9970
    const accSlots = {
      '\u9879\u94FE': '.pos-neck',
      '\u624B\u956F': '.pos-wrist',
      '\u6212\u6307': '.pos-ring'
    };
    Object.entries(accSlots).forEach(([slotName, selector]) => {
      const item = Object.values(\u88C5\u5907\u5217\u8868).find(e => e && e.\u90E8\u4F4D === slotName && isEquipEquipped(e));
      const $slot = $panel.find(selector);

      if (item && item.\u540D\u79F0) {
        setEquipLabelWithQuality($slot, item.\u540D\u79F0, item.\u54C1\u8D28 || '\u666E\u901A');
      } else {
        setEmptySlotLabel($slot, slotName);
      }
    });

    const $specialSlot = $panel.find('.pos-special');
    if (\u7279\u6B8A\u88C5\u5907 && \u7279\u6B8A\u88C5\u5907.\u540D\u79F0) {
      setEquipLabelWithQuality($specialSlot, \u7279\u6B8A\u88C5\u5907.\u540D\u79F0, \u7279\u6B8A\u88C5\u5907.\u54C1\u8D28 || '\u666E\u901A');
    } else {
      setEmptySlotLabel($specialSlot, '\u7279\u6B8A');
    }

    // ===== \u80CC\u5305\u7269\u54C1 =====
    const \u9053\u5177 = \u80CC\u5305.\u9053\u5177 || {};
    const warehousePathSet = getWarehousePathSet(data);
    const warehouseEntries = getWarehouseEntries(data);
    const \u9053\u5177Items = Object.entries(\u9053\u5177).filter(([name, item]) => {
      if (!item) return false;
      const quantity = Number(item.\u6570\u91CF ?? 1);
      if (quantity <= 0) return false;
      return !warehousePathSet.has(buildWarehouseItemPath(name));
    });
    // \u88C5\u5907\u7BB1：\u4ECE\u88C5\u5907\u5217\u8868\u4E2D\u7B5B\u9009\u88C5\u5907\u7BB1=true \u4E14\u4E0D\u5728\u4ED3\u5E93\u4E2D\u7684\u88C5\u5907
    const \u88C5\u5907\u7BB1Items = Object.entries(\u88C5\u5907\u5217\u8868).filter(([key, equip]) => (
      equip && isEquipStored(equip) && !warehousePathSet.has(buildWarehouseEquipPath(key))
    ));
    const \u901A\u7528\u5E01 = \u80CC\u5305.\u901A\u7528\u5E01 || 0;

    // \u66F4\u65B0\u901A\u7528\u5E01\u663E\u793A
    const formattedGold = formatCompactChineseNumberParts(\u901A\u7528\u5E01);
    const goldHtml = formattedGold.map((part) => (
      `<span class="gold-${part.kind}">${part.text}</span>`
    )).join('');
    $panel.find('.gold-amount').html(goldHtml).attr('title', String(\u901A\u7528\u5E01));
    $panel.find('.inv-gold-display').attr('title', String(\u901A\u7528\u5E01));

    const $invContainer = $panel.find('.inv-container');
    const $invGrid = $panel.find('.inv-grid');
    const currentView = $invGrid.attr('data-view') || 'items';
    const isBatchMode = $invContainer.hasClass('batch-mode');
    const batchAction = $invContainer.attr('data-batch-action') === 'warehouse' ? 'warehouse' : 'destroy';
    const warehouseButtonMeta = getWarehouseButtonMeta(currentView);
    $panel.find('#inv-batch-destroy-btn').toggleClass('active', isBatchMode && batchAction === 'destroy');
    $panel.find('#inv-batch-warehouse-btn')
      .toggleClass('active', isBatchMode && batchAction === 'warehouse')
      .attr('title', warehouseButtonMeta.title)
      .html(`<i class="${warehouseButtonMeta.icon}"></i>`);
    $invGrid.empty();

    // \u6279\u91CF\u6A21\u5F0F\u4E0B\u663E\u793A\u5E95\u90E8\u64CD\u4F5C\u680F
    if (isBatchMode) {
      if (!$panel.find('.inv-batch-bar').length) {
        $invContainer.append('<div class="inv-batch-bar"></div>');
      }
      $panel.find('.inv-batch-bar').html(`
        <label class="batch-select-all"><input type="checkbox" class="batch-check-all" /> Chọn tất cả</label>
        ${batchAction === 'warehouse'
          ? `<div class="inv-batch-actions">
              ${currentView !== 'warehouse'
            ? '<button class="batch-warehouse-hint" type="button" title="Giải thích kho"><i class="ri-error-warning-fill"></i></button>'
            : ''}
              <button class="batch-warehouse-confirm"><i class="${warehouseButtonMeta.icon}"></i> ${warehouseButtonMeta.confirmText}</button>
            </div>`
          : '<button class="batch-destroy-confirm"><i class="ri-delete-bin-line"></i> Phá hủy mục đã chọn</button>'}
      `);
    } else {
      $panel.find('.inv-batch-bar').remove();
    }

    if (currentView === 'items') {
      // \u663E\u793A\u9053\u5177\u89C6\u56FE
      \u9053\u5177Items.forEach(([name, item]) => {
        const qualityColor = getQualityColor(item.\u54C1\u8D28);
        const icon = getItemIcon(name, item);
        const checkHtml = isBatchMode ? `<input type="checkbox" class="batch-check" data-batch-type="item" data-batch-key="${name}" />` : '';
        $invGrid.append(`
          <div class="inv-item inv-item-card ${isBatchMode ? 'batch-selectable' : ''}" title="${translateStatusBarRuntimeText(name)}: ${translateStatusBarRuntimeText(item.\u63CF\u8FF0 || '')}" data-item-name="${name}" style="border-color: ${qualityColor}; background: ${qualityColor}08;">
            ${checkHtml}
            <span class="inv-icon">${icon}</span>
            ${item.\u6570\u91CF > 1 ? `<span class="inv-count">${item.\u6570\u91CF}</span>` : ''}
            <span class="inv-item-name" style="color: ${qualityColor};">${translateStatusBarRuntimeText(name)}</span>
          </div>
        `);
      });

      // \u586B\u5145\u7A7A\u683C\u5B50（\u6700\u5C11\u663E\u793A8\u683C）
      if (!isBatchMode) {
        const currentItems = $invGrid.children().length;
        for (let i = currentItems; i < 8; i++) {
          $invGrid.append('<div class="inv-item"><span class="inv-icon"></span></div>');
        }
      }
    } else if (currentView === 'equipment') {
      // \u663E\u793A\u88C5\u5907\u7BB1\u89C6\u56FE
      if (\u88C5\u5907\u7BB1Items.length === 0) {
        $invGrid.append('<div class="inv-empty-hint">Hòm trang bị trống</div>');
      } else {
        \u88C5\u5907\u7BB1Items.forEach(([key, equip]) => {
          const qualityColor = getQualityColor(equip.\u54C1\u8D28);
          const typeIcon = getEquipTypeIcon(equip.\u7C7B\u578B, equip.\u90E8\u4F4D);
          const displayName = equip.\u540D\u79F0 || key.replace(/_\d+$/, '');
          const enhance = equip.\u5F3A\u5316\u7B49\u7EA7 || 0;
          const enhanceText = enhance > 0 ? `+${enhance}` : '';
          const checkHtml = isBatchMode ? `<input type="checkbox" class="batch-check" data-batch-type="equip" data-batch-key="${key}" />` : '';
          $invGrid.append(`
            <div class="inv-item equip-box-item ${isBatchMode ? 'batch-selectable' : ''}" title="${translateStatusBarRuntimeText(displayName)}" data-equip-key="${key}" style="border-color: ${qualityColor}; background: ${qualityColor}08;">
              ${checkHtml}
              <span class="inv-icon">${typeIcon}</span>
              ${enhanceText ? `<span class="inv-enhance">${enhanceText}</span>` : ''}
              <span class="inv-equip-name" style="color: ${qualityColor};">${translateStatusBarRuntimeText(displayName)}</span>
            </div>
          `);
        });
      }
    } else if (currentView === 'warehouse') {
      if (warehouseEntries.length === 0) {
        $invGrid.append('<div class="inv-empty-hint">Kho trống</div>');
      } else {
        warehouseEntries.forEach((entry) => {
          const checkHtml = isBatchMode ? `<input type="checkbox" class="batch-check" data-batch-type="${entry.kind}" data-batch-key="${entry.key}" />` : '';
          if (entry.kind === 'item') {
            const item = entry.item;
            const qualityColor = getQualityColor(item.\u54C1\u8D28);
            const icon = getItemIcon(entry.name, item);
            $invGrid.append(`
              <div class="inv-item inv-item-card ${isBatchMode ? 'batch-selectable' : ''}" title="${translateStatusBarRuntimeText(entry.name)}: ${translateStatusBarRuntimeText(item.\u63CF\u8FF0 || '')}" data-item-name="${entry.name}" style="border-color: ${qualityColor}; background: ${qualityColor}08;">
                ${checkHtml}
                <span class="inv-icon">${icon}</span>
                ${item.\u6570\u91CF > 1 ? `<span class="inv-count">${item.\u6570\u91CF}</span>` : ''}
                <span class="inv-item-name" style="color: ${qualityColor};">${translateStatusBarRuntimeText(entry.name)}</span>
              </div>
            `);
            return;
          }

          const equip = entry.equip;
          const qualityColor = getQualityColor(equip.\u54C1\u8D28);
          const typeIcon = getEquipTypeIcon(equip.\u7C7B\u578B, equip.\u90E8\u4F4D);
          const enhance = equip.\u5F3A\u5316\u7B49\u7EA7 || 0;
          const enhanceText = enhance > 0 ? `+${enhance}` : '';
          const isEquipped = isEquipEquipped(equip);
          const cardClass = isEquipped ? 'warehouse-equipped-item' : 'equip-box-item';
          const titleText = isEquipped ? `${translateStatusBarRuntimeText(entry.name)} (đã mặc)` : translateStatusBarRuntimeText(entry.name);
          $invGrid.append(`
            <div class="inv-item ${cardClass} ${isBatchMode ? 'batch-selectable' : ''}" title="${titleText}" data-equip-key="${entry.key}" style="border-color: ${qualityColor}; background: ${qualityColor}08;">
              ${checkHtml}
              <span class="inv-icon">${typeIcon}</span>
              ${enhanceText ? `<span class="inv-enhance">${enhanceText}</span>` : ''}
              <span class="inv-equip-name" style="color: ${qualityColor};">${translateStatusBarRuntimeText(entry.name)}</span>
              ${isEquipped ? '<span class="inv-warehouse-state">Đã mặc</span>' : ''}
            </div>
          `);
        });
      }
    }

    // ===== \u4EFB\u52A1\u5217\u8868 =====
    const \u4EFB\u52A1\u5217\u8868 = data.\u4EFB\u52A1\u5217\u8868 || {};
    const questEntries = Object.entries(\u4EFB\u52A1\u5217\u8868);

    const $questList = $panel.find('#quest-list-body');
    $questList.empty();

    if (questEntries.length === 0) {
      $questList.append(`<div class="quest-empty">
        <i class="ri-file-list-3-line"></i>
        <span>Chưa có nhiệm vụ</span>
      </div>`);
    } else {
      questEntries.forEach(([name, quest]) => {
        const \u59D4\u6258\u65B9 = translateStatusBarRuntimeText(quest.\u59D4\u6258\u65B9 || '');
        const \u6807\u9898 = translateStatusBarRuntimeText(quest.\u6807\u9898 || '');
        const \u5956\u52B1 = translateStatusBarRuntimeText(quest.\u5956\u52B1 || '');
        const \u76EE\u6807 = translateStatusBarRuntimeText(quest.\u76EE\u6807 || '');
        const \u7B80\u4ECB = translateStatusBarRuntimeText(quest.\u7B80\u4ECB || '');
        const \u4EA4\u4ED8 = translateStatusBarRuntimeText(quest.\u4EA4\u4ED8 || '');
        const questDisplayName = translateStatusBarRuntimeText(name);

        $questList.append(`
          <div class="quest-card active" data-quest-name="${name}">
            <div class="quest-card-header">
              <i class="ri-compass-3-line quest-status-icon"></i>
              <span class="quest-name">${questDisplayName}</span>
              <div class="quest-header-right">
                ${\u59D4\u6258\u65B9 ? `<span class="quest-status-tag">${\u59D4\u6258\u65B9}</span>` : ''}
                <button class="quest-delete-btn" data-quest="${name}" title="Xóa nhiệm vụ"><i class="ri-close-line"></i></button>
              </div>
            </div>
            ${\u6807\u9898 ? `<div class="quest-desc" style="font-weight:600;margin-bottom:2px">${\u6807\u9898}</div>` : ''}
            ${\u7B80\u4ECB ? `<div class="quest-desc">${\u7B80\u4ECB}</div>` : ''}
            ${\u76EE\u6807 ? `<div class="quest-objective"><i class="ri-focus-3-line"></i> ${\u76EE\u6807}</div>` : ''}
            ${\u5956\u52B1 ? `<div class="quest-reward"><i class="ri-gift-line"></i> ${\u5956\u52B1}</div>` : ''}
            ${\u4EA4\u4ED8 ? `<div class="quest-objective"><i class="ri-map-pin-line"></i> Giao trả: ${\u4EA4\u4ED8}</div>` : ''}
          </div>
        `);
      });
    }

    // ===== \u96BE\u5EA6\u8C03\u63A7 =====
    renderDifficultyPanel(data);

    updateSkillTreeUI(data);

    log.info('Hoàn tất cập nhật UI thanh trạng thái');
  };

  /**
   * \u81EA\u52A8\u5B66\u4E60\u5DF2\u89E3\u9501\u7684\u6280\u80FD\u5E76\u88C5\u5907\u5230\u7A7A\u69FD\u4F4D
   * @param {object} skillTree - \u6280\u80FD\u6811\u6570\u636E
   * @param {number} charLevel - \u89D2\u8272\u7B49\u7EA7
   * @returns {boolean} - \u662F\u5426\u6709\u53D8\u66F4
   */
  const autoLearnAndEquipSkills = (skillTree, charLevel, \u4EBA\u7269, sourceData = null) => {
    if (!skillTree || !skillTree.\u6280\u80FD\u5217\u8868 || !\u4EBA\u7269) return false;

    let hasChanges = false;
    const skillList = skillTree.\u6280\u80FD\u5217\u8868;
    // \u7EDF\u4E00\u4F7F\u7528\u672C\u6B21\u5237\u65B0\u4F20\u5165\u7684\u6570\u636E，\u907F\u514D\u81EA\u52A8\u5B66\u4E60\u8FC7\u7A0B\u4E2D\u5F15\u7528\u672A\u5B9A\u4E49\u7684\u4E34\u65F6\u53D8\u91CF。
    const latestDataForAuto = sourceData || fetchLatestMvuData();
    const skillSystemMode = getSkillSystemMode(latestDataForAuto);
    const autoCombatMode = getCombatValueMode(latestDataForAuto);

    // \u786E\u4FDD\u6280\u80FD\u69FD\u5B58\u5728
    if (!\u4EBA\u7269.\u4E3B\u52A8\u6280\u80FD\u69FD) \u4EBA\u7269.\u4E3B\u52A8\u6280\u80FD\u69FD = {};
    if (!\u4EBA\u7269.\u89C9\u9192\u6280\u80FD\u69FD) \u4EBA\u7269.\u89C9\u9192\u6280\u80FD\u69FD = {};
    const slotConfig = getSkillSlotConfig(latestDataForAuto);
    const projectedSlotCounts = {
      \u4E3B\u52A8\u6280\u80FD\u69FD: Object.keys(\u4EBA\u7269.\u4E3B\u52A8\u6280\u80FD\u69FD || {}).length,
      \u89C9\u9192\u6280\u80FD\u69FD: Object.keys(\u4EBA\u7269.\u89C9\u9192\u6280\u80FD\u69FD || {}).length
    };

    // \u904D\u5386\u6240\u6709\u6280\u80FD，\u81EA\u52A8\u5B66\u4E60\u5DF2\u89E3\u9501\u4F46\u672A\u5B66\u4E60\u7684\u6280\u80FD
    Object.entries(skillList).forEach(([skillName, skill]) => {
      if (!skill || typeof skill !== 'object' || Array.isArray(skill)) {
        log.warn(`[Cây kỹ năng] Bỏ qua dữ liệu kỹ năng không hợp lệ: ${skillName}`);
        return;
      }
      const normalizedTier = normalizeSkillTierKey(skill.\u9636\u4F4D);
      const tier = TIER_CONFIG[normalizedTier];
      if (!tier) return;

      const isUnlocked = charLevel >= tier.\u4E60\u5F97\u7B49\u7EA7;
      const currentLevel = skill.\u5F53\u524D\u7B49\u7EA7 || 0;

      // \u5982\u679C\u5DF2\u89E3\u9501\u4F46\u672A\u5B66\u4E60，\u81EA\u52A8\u8BBE\u7F6E\u4E3A1\u7EA7
      if (isUnlocked && currentLevel === 0) {
        skill.\u5F53\u524D\u7B49\u7EA7 = 1;
        hasChanges = true;
        log.info(`Tự học kỹ năng: ${skillName}`);

        // \u5C1D\u8BD5\u81EA\u52A8\u88C5\u5907\u5230\u7A7A\u69FD\u4F4D
        const isAwakening = normalizedTier.includes('\u89C9\u9192');
        if (skillSystemMode === 'combo' && !isAwakening) {
          return;
        }
        const slotKey = isAwakening ? '\u89C9\u9192\u6280\u80FD\u69FD' : '\u4E3B\u52A8\u6280\u80FD\u69FD';
        const maxSlots = isAwakening ? slotConfig.awakening : slotConfig.main;

        // \u68C0\u67E5\u662F\u5426\u5DF2\u88C5\u5907
        if (!\u4EBA\u7269[slotKey][skillName]) {
          // \u8BA1\u7B97\u5F53\u524D\u5DF2\u88C5\u5907\u6570\u91CF
          const equippedCount = projectedSlotCounts[slotKey] || 0;

          // \u5982\u679C\u8FD8\u6709\u7A7A\u69FD\u4F4D，\u81EA\u52A8\u88C5\u5907
          if (equippedCount < maxSlots) {
            const tierConfig = TIER_CONFIG[normalizedTier] || {};
            // \u8BA1\u7B97\u88C5\u5907\u6280\u80FD\u7B49\u7EA7\u52A0\u6210
            const autoEquip\u88C5\u5907\u5217\u8868 = latestDataForAuto?.\u4EBA\u7269?.\u88C5\u5907\u5217\u8868 || {};
            const autoEquipBonuses = collectAllEquipBonuses(autoEquip\u88C5\u5907\u5217\u8868);
            const autoTierBonus = autoEquipBonuses[normalizedTier] || 0;
            const autoIsAwakening = normalizedTier.includes('\u89C9\u9192');
            const autoEffectiveLevel = autoIsAwakening ? Math.min(1 + autoTierBonus, 3) : 1 + autoTierBonus;
            const autoInitialDamage = calcSkillDamage({ ...skill, \u5F53\u524D\u7B49\u7EA7: autoEffectiveLevel }, autoCombatMode);
            \u4EBA\u7269[slotKey][skillName] = {
              \u540D\u79F0: skill.\u540D\u79F0 || skillName,
              \u7C7B\u578B: skill.\u7C7B\u578B || '\u4E3B\u52A8',
              \u6280\u80FD\u7B49\u7EA7: autoEffectiveLevel,
              \u51B7\u5374\u4E2D: false,
              \u4F24\u5BB3\u500D\u7387: autoInitialDamage,
              \u4F24\u5BB3\u6210\u957F\u503C: calcFixedSkillDamageStep(skill, autoInitialDamage, autoEffectiveLevel, DAMAGE_VERSION, autoCombatMode),
              \u4F24\u5BB3\u500D\u7387\u7248\u672C: DAMAGE_VERSION,
              \u9636\u4F4D: normalizedTier,
              \u53EC\u5524\u7269\u540D\u79F0: skill.\u53EC\u5524\u7269\u540D\u79F0 || '',
              \u7279\u6B8A\u6548\u679C: getSpecialEffectObj({ ...skill, \u5F53\u524D\u7B49\u7EA7: autoEffectiveLevel }),
              \u63CF\u8FF0: skill.\u63CF\u8FF0 || ''
            };
            projectedSlotCounts[slotKey] = equippedCount + 1;
            skill.\u662F\u5426\u88C5\u5907 = true;
            log.info(`Tự trang bị kỹ năng: ${skillName} vào ${translateStatusBarRuntimeText(slotKey)}`);
          }
        }
      }
    });

    return hasChanges;
  };

  // ==================== \u96BE\u5EA6\u8C03\u63A7\u9762\u677F ====================
  const DIFF_PRESETS = {
    easy: { label: 'Dễ', icon: 'ri-emotion-happy-line', color: '#00b894', \u6742\u5175: { \u4F24\u5BB3\u500D\u7387: 0.5, HP\u500D\u7387: 0.5 }, \u7CBE\u9510: { \u4F24\u5BB3\u500D\u7387: 1, HP\u500D\u7387: 1 }, \u9996\u9886: { \u4F24\u5BB3\u500D\u7387: 1.5, HP\u500D\u7387: 4 }, \u9886\u4E3B: { \u4F24\u5BB3\u500D\u7387: 2, HP\u500D\u7387: 12 }, \u4F20\u5947: { \u4F24\u5BB3\u500D\u7387: 2, HP\u500D\u7387: 24 } },
    normal: { label: 'Thường', icon: 'ri-emotion-normal-line', color: '#0984e3', \u6742\u5175: { \u4F24\u5BB3\u500D\u7387: 1, HP\u500D\u7387: 2 }, \u7CBE\u9510: { \u4F24\u5BB3\u500D\u7387: 1.5, HP\u500D\u7387: 4 }, \u9996\u9886: { \u4F24\u5BB3\u500D\u7387: 2, HP\u500D\u7387: 10 }, \u9886\u4E3B: { \u4F24\u5BB3\u500D\u7387: 2.5, HP\u500D\u7387: 20 }, \u4F20\u5947: { \u4F24\u5BB3\u500D\u7387: 3, HP\u500D\u7387: 40 } },
    hard: { label: 'Khó', icon: 'ri-emotion-unhappy-line', color: '#e17055', \u6742\u5175: { \u4F24\u5BB3\u500D\u7387: 1, HP\u500D\u7387: 5 }, \u7CBE\u9510: { \u4F24\u5BB3\u500D\u7387: 2, HP\u500D\u7387: 8 }, \u9996\u9886: { \u4F24\u5BB3\u500D\u7387: 3, HP\u500D\u7387: 22 }, \u9886\u4E3B: { \u4F24\u5BB3\u500D\u7387: 4, HP\u500D\u7387: 40 }, \u4F20\u5947: { \u4F24\u5BB3\u500D\u7387: 5, HP\u500D\u7387: 80 } },
    king: { label: 'Vương giả', icon: 'ri-vip-crown-line', color: '#6c5ce7', \u6742\u5175: { \u4F24\u5BB3\u500D\u7387: 2, HP\u500D\u7387: 6 }, \u7CBE\u9510: { \u4F24\u5BB3\u500D\u7387: 3, HP\u500D\u7387: 10 }, \u9996\u9886: { \u4F24\u5BB3\u500D\u7387: 4, HP\u500D\u7387: 24 }, \u9886\u4E3B: { \u4F24\u5BB3\u500D\u7387: 5, HP\u500D\u7387: 40 }, \u4F20\u5947: { \u4F24\u5BB3\u500D\u7387: 6, HP\u500D\u7387: 80 } },
    nightmare: { label: 'Ác mộng', icon: 'ri-skull-line', color: '#d63031', \u6742\u5175: { \u4F24\u5BB3\u500D\u7387: 3, HP\u500D\u7387: 10 }, \u7CBE\u9510: { \u4F24\u5BB3\u500D\u7387: 4, HP\u500D\u7387: 16 }, \u9996\u9886: { \u4F24\u5BB3\u500D\u7387: 6, HP\u500D\u7387: 40 }, \u9886\u4E3B: { \u4F24\u5BB3\u500D\u7387: 8, HP\u500D\u7387: 70 }, \u4F20\u5947: { \u4F24\u5BB3\u500D\u7387: 10, HP\u500D\u7387: 120 } }
  };
  const DIFF_TIERS = ['\u6742\u5175', '\u7CBE\u9510', '\u9996\u9886', '\u9886\u4E3B', '\u4F20\u5947'];
  const NEW_DIFF_BASELINE = {
    \u6742\u5175: { \u4F24\u5BB3\u500D\u7387: 1, HP\u500D\u7387: 1.5 },
    \u7CBE\u9510: { \u4F24\u5BB3\u500D\u7387: 1.5, HP\u500D\u7387: 3 },
    \u9996\u9886: { \u4F24\u5BB3\u500D\u7387: 2, HP\u500D\u7387: 7 },
    \u9886\u4E3B: { \u4F24\u5BB3\u500D\u7387: 2, HP\u500D\u7387: 10 },
    \u4F20\u5947: { \u4F24\u5BB3\u500D\u7387: 2.5, HP\u500D\u7387: 20 }
  };
  const scaleDiffValue = (value, scale) => parseFloat((value * scale).toFixed(2));
  const createNewDiffPreset = ({ label, icon, color }, damageScale = 1, hpScale = 1, roundHp = false) => {
    const preset = { label, icon, color };
    DIFF_TIERS.forEach(tier => {
      preset[tier] = {
        \u4F24\u5BB3\u500D\u7387: scaleDiffValue(NEW_DIFF_BASELINE[tier].\u4F24\u5BB3\u500D\u7387, damageScale),
        HP\u500D\u7387: roundHp ? Math.round(NEW_DIFF_BASELINE[tier].HP\u500D\u7387 * hpScale) : scaleDiffValue(NEW_DIFF_BASELINE[tier].HP\u500D\u7387, hpScale)
      };
    });
    return preset;
  };
  const NEW_DIFF_PRESETS = {
    normal: createNewDiffPreset({ label: 'Thường', icon: 'ri-emotion-normal-line', color: '#0984e3' }),
    hard: createNewDiffPreset({ label: 'Khó', icon: 'ri-emotion-unhappy-line', color: '#e17055' }, 1.2, 2.7, true)
  };
  const DIFF_PRESET_ORDER_BY_MODE = {
    classic: ['easy', 'normal', 'hard', 'king', 'nightmare'],
    new: ['normal', 'hard']
  };

  const getDiffMode = (modeOrData = DEFAULT_COMBAT_VALUE_MODE) => (
    typeof modeOrData === 'string' ? normalizeCombatValueMode(modeOrData) : getCombatValueMode(modeOrData)
  );

  const getDiffPresetsByMode = (modeOrData = DEFAULT_COMBAT_VALUE_MODE) => {
    const mode = getDiffMode(modeOrData);
    return mode === 'new' ? NEW_DIFF_PRESETS : DIFF_PRESETS;
  };

  const normalizeDifficultyKeyForMode = (key, modeOrData = DEFAULT_COMBAT_VALUE_MODE) => {
    const mode = getDiffMode(modeOrData);
    if (mode === 'new') {
      return ['hard', 'king', 'nightmare'].includes(key) ? 'hard' : 'normal';
    }
    return DIFF_PRESETS[key] ? key : 'easy';
  };

  const getDifficultyUnlockLevel = (preset, modeOrData = DEFAULT_COMBAT_VALUE_MODE) => {
    const mode = getDiffMode(modeOrData);
    if (preset === 'custom' || preset === 'easy' || preset === 'normal') return 1;
    if (mode === 'new') return 1;
    const order = DIFF_PRESET_ORDER_BY_MODE[mode] || DIFF_PRESET_ORDER_BY_MODE.classic;
    const index = order.indexOf(preset);
    if (index <= 0) return 1;
    return index * 10;
  };

  const isDifficultyUnlocked = (preset, charLevel, modeOrData = DEFAULT_COMBAT_VALUE_MODE) => {
    const safeLevel = Math.max(1, Number(charLevel) || 1);
    return safeLevel >= getDifficultyUnlockLevel(preset, modeOrData);
  };

  const getDiffPresetData = (key, modeOrData = DEFAULT_COMBAT_VALUE_MODE) => {
    const mode = getDiffMode(modeOrData);
    const normalizedKey = normalizeDifficultyKeyForMode(key, mode);
    const p = getDiffPresetsByMode(mode)[normalizedKey];
    if (!p) return null;
    const out = {};
    DIFF_TIERS.forEach(t => { out[t] = { \u4F24\u5BB3\u500D\u7387: p[t].\u4F24\u5BB3\u500D\u7387, HP\u500D\u7387: p[t].HP\u500D\u7387 }; });
    return out;
  };

  const detectCurrentPreset = (\u500D\u7387, modeOrData = DEFAULT_COMBAT_VALUE_MODE) => {
    for (const [key, preset] of Object.entries(getDiffPresetsByMode(modeOrData))) {
      const match = DIFF_TIERS.every(t => {
        const cur = \u500D\u7387[t] || {};
        return cur.\u4F24\u5BB3\u500D\u7387 === preset[t].\u4F24\u5BB3\u500D\u7387 && cur.HP\u500D\u7387 === preset[t].HP\u500D\u7387;
      });
      if (match) return key;
    }
    return null;
  };

  // \u81EA\u5B9A\u4E49\u96BE\u5EA6\u8C03\u8282\u8303\u56F4
  const CUSTOM_DIFF_RANGE = { \u4F24\u5BB3\u500D\u7387: { min: 0.1, max: 999, step: 0.1 }, HP\u500D\u7387: { min: 0.1, max: 999, step: 0.1 } };

  // \u96BE\u5EA6\u500D\u7387\u663E\u793A\u683C\u5F0F\u5316（\u53BB\u6389\u591A\u4F59\u5C0F\u65700）
  const formatDiffValue = (val) => {
    const n = parseFloat(val);
    if (!Number.isFinite(n)) return '1';
    return n.toFixed(1).replace(/\.0$/, '');
  };

  // \u6536\u96C6\u5F53\u524D\u81EA\u5B9A\u4E49\u7F16\u8F91\u5668\u4E2D\u7684\u500D\u7387\u503C
  const collectCustomDiffFromEditor = ($panel) => {
    const draft = {};
    DIFF_TIERS.forEach(t => {
      draft[t] = {
        \u4F24\u5BB3\u500D\u7387: parseFloat($panel.find(`.diff-custom-stepper[data-tier="${t}"][data-stat="\u4F24\u5BB3\u500D\u7387"]`).attr('data-value')) || 1,
        HP\u500D\u7387: parseFloat($panel.find(`.diff-custom-stepper[data-tier="${t}"][data-stat="HP\u500D\u7387"]`).attr('data-value')) || 1
      };
    });
    return draft;
  };

  const renderDifficultyPanel = (data) => {
    const { $ } = getCore();
    const $panel = $(`#${SCRIPT_ID}-panel`);
    const diffPresets = getDiffPresetsByMode(data);
    const \u500D\u7387 = data?.\u7CFB\u7EDF\u914D\u7F6E?.\u654C\u4EBA\u500D\u7387 || getDiffPresetData('easy', data);
    const charLevel = Math.max(1, Number(data?.\u4EBA\u7269?.\u7B49\u7EA7) || 1);
    const current = detectCurrentPreset(\u500D\u7387, data);

    const $presets = $panel.find('.diff-presets');
    $presets.empty();
    for (const [key, p] of Object.entries(diffPresets)) {
      const unlocked = isDifficultyUnlocked(key, charLevel, data);
      const unlockLevel = getDifficultyUnlockLevel(key, data);
      $presets.append(`
        <div class="diff-btn ${current === key ? 'active' : ''} ${unlocked ? '' : 'locked'}" data-preset="${key}" data-unlocked="${unlocked ? 'true' : 'false'}" data-unlock-level="${unlockLevel}" style="--btn-color:${p.color}">
          <i class="${p.icon}"></i>
          <span>${p.label}</span>
          ${unlocked ? '' : `<span class="diff-btn-meta">Mở khóa Lv.${unlockLevel}</span>`}
        </div>
      `);
    }
    // \u81EA\u5B9A\u4E49\u6309\u94AE
    $presets.append(`
      <div class="diff-btn ${current === null ? 'active' : ''}" data-preset="custom" data-unlocked="true" data-unlock-level="1" style="--btn-color:#636e72">
        <i class="ri-settings-3-line"></i>
        <span>Tự định nghĩa</span>
      </div>
    `);

    // \u663E\u793A\u5F53\u524D\u500D\u7387\u9884\u89C8
    const $body = $panel.find('#diff-tiers-body');
    $body.empty();

    if (current !== null) {
      const presetInfo = diffPresets[current];
      $body.append(`<div class="diff-preview-title" style="color:${presetInfo.color}"><i class="${presetInfo.icon}"></i> Chế độ ${presetInfo.label}</div>`);
      $body.append(`<div class="diff-preview-grid">${DIFF_TIERS.map(t => {
        const d = \u500D\u7387[t] || { \u4F24\u5BB3\u500D\u7387: 1, HP\u500D\u7387: 1 };
        return `<div class="diff-preview-row"><span class="diff-preview-tier">${translateStatusBarRuntimeText(t)}</span><span class="diff-preview-val">Sát thương ×${d.\u4F24\u5BB3\u500D\u7387} HP ×${d.HP\u500D\u7387}</span></div>`;
      }).join('')}</div>`);
    } else {
      // \u5F53\u524D\u500D\u7387\u4E0D\u5339\u914D\u4EFB\u4E00\u9884\u8BBE\u65F6，\u6309 MVU \u5F53\u524D\u503C\u5C55\u793A\u81EA\u5B9A\u4E49\u7F16\u8F91\u5668
      renderCustomDiffEditor($body, \u500D\u7387);
    }
  };

  const renderCustomDiffEditor = ($container, \u500D\u7387) => {
    $container.append(`<div class="diff-preview-title" style="color:#636e72"><i class="ri-settings-3-line"></i> Chế độ tự định nghĩa</div>`);
    const rows = DIFF_TIERS.map(tier => {
      const d = \u500D\u7387[tier] || { \u4F24\u5BB3\u500D\u7387: 1, HP\u500D\u7387: 1 };
      const atkR = CUSTOM_DIFF_RANGE.\u4F24\u5BB3\u500D\u7387;
      const hpR = CUSTOM_DIFF_RANGE.HP\u500D\u7387;
      const atkQuickMult = 10; // 0.1 x 10 = 1.0
      const hpQuickMult = 50;  // 0.1 x 50 = 5.0
      const atkQuickLabel = formatDiffValue(atkR.step * atkQuickMult);
      const hpQuickLabel = formatDiffValue(hpR.step * hpQuickMult);
      return `<div class="diff-custom-tier">
        <div class="diff-custom-tier-name">${translateStatusBarRuntimeText(tier)}</div>
        <div class="diff-custom-slider-row">
          <label>Sát thương ×<span class="diff-slider-val" data-tier="${tier}" data-stat="\u4F24\u5BB3\u500D\u7387">${formatDiffValue(d.\u4F24\u5BB3\u500D\u7387)}</span></label>
          <div class="diff-custom-stepper" data-tier="${tier}" data-stat="\u4F24\u5BB3\u500D\u7387" data-min="${atkR.min}" data-max="${atkR.max}" data-step="${atkR.step}" data-value="${d.\u4F24\u5BB3\u500D\u7387}">
            <button type="button" class="diff-adjust-btn diff-adjust-quick" data-mult="-${atkQuickMult}">-${atkQuickLabel}</button>
            <button type="button" class="diff-adjust-btn" data-mult="-1"><i class="ri-subtract-line"></i></button>
            <button type="button" class="diff-adjust-btn" data-mult="1"><i class="ri-add-line"></i></button>
            <button type="button" class="diff-adjust-btn diff-adjust-quick" data-mult="${atkQuickMult}">+${atkQuickLabel}</button>
          </div>
        </div>
        <div class="diff-custom-slider-row">
          <label>HP ×<span class="diff-slider-val" data-tier="${tier}" data-stat="HP\u500D\u7387">${formatDiffValue(d.HP\u500D\u7387)}</span></label>
          <div class="diff-custom-stepper" data-tier="${tier}" data-stat="HP\u500D\u7387" data-min="${hpR.min}" data-max="${hpR.max}" data-step="${hpR.step}" data-value="${d.HP\u500D\u7387}">
            <button type="button" class="diff-adjust-btn diff-adjust-quick" data-mult="-${hpQuickMult}">-${hpQuickLabel}</button>
            <button type="button" class="diff-adjust-btn" data-mult="-1"><i class="ri-subtract-line"></i></button>
            <button type="button" class="diff-adjust-btn" data-mult="1"><i class="ri-add-line"></i></button>
            <button type="button" class="diff-adjust-btn diff-adjust-quick" data-mult="${hpQuickMult}">+${hpQuickLabel}</button>
          </div>
        </div>
      </div>`;
    }).join('');
    $container.append(`<div class="diff-custom-editor">${rows}
      <button class="diff-custom-save"><i class="ri-save-line"></i> Lưu độ khó tự định nghĩa</button>
    </div>`);
  };

  const saveDifficultyToMvu = async (\u500D\u7387, choice, modeOrData = DEFAULT_COMBAT_VALUE_MODE) => {
    const mode = getDiffMode(modeOrData);
    const patches = [
      { op: 'replace', path: '/\u7CFB\u7EDF\u914D\u7F6E/\u654C\u4EBA\u500D\u7387', value: \u500D\u7387 }
    ];
    if (choice) {
      const isCustom = choice === 'custom';
      const difficultyKey = isCustom ? 'custom' : normalizeDifficultyKeyForMode(choice, mode);
      patches.push({ op: 'add', path: '/\u7CFB\u7EDF\u914D\u7F6E/\u96BE\u5EA6', value: difficultyKey });
    }

    const success = await applyMvuPatches(patches);
    if (!success) {
      log.warn('[Điều chỉnh độ khó] Lưu thất bại');
      return false;
    }

    log.info(`[Điều chỉnh độ khó] Đã lưu độ khó: ${choice || 'unknown'}`, \u500D\u7387);
    return true;
  };

  /**
   * \u66F4\u65B0\u6280\u80FD\u6811UI
   */
  const updateSkillTreeUI = (data) => {
    const { $ } = getCore();
    const $panel = $(`#${SCRIPT_ID}-panel`);
    $panel.find('.skill-preset-import-btn').toggle(!isHardcoreMode(data));
    const skillTree = data?.\u4EBA\u7269?.\u6280\u80FD\u6811 || {};
    const skillList = skillTree.\u6280\u80FD\u5217\u8868 || {};
    const className = data?.\u4EBA\u7269?.\u804C\u4E1A || '';
    const skillSystemMode = getSkillSystemMode(data);
    let comboPlan = skillSystemMode === 'combo' ? getComboSlotPlan(data) : null;
    const slots = { \u4E3B\u52A8\u6280\u80FD\u69FD: data?.\u4EBA\u7269?.\u4E3B\u52A8\u6280\u80FD\u69FD || {}, \u89C9\u9192\u6280\u80FD\u69FD: data?.\u4EBA\u7269?.\u89C9\u9192\u6280\u80FD\u69FD || {} };
    const totalSP = skillTree.\u603BSP || 0;
    const usedSP = skillTree.\u5DF2\u4F7F\u7528SP || 0;
    const charLevel = data?.\u4EBA\u7269?.\u7B49\u7EA7 || 1;

    // \u81EA\u52A8\u5B66\u4E60\u5931\u8D25\u4E0D\u5E94\u963B\u65AD\u540E\u7EED\u6280\u80FD\u6811\u6E32\u67D3，\u5426\u5219\u9996\u6B21\u6253\u5F00\u65F6\u4F1A\u8868\u73B0\u4E3A\u6574\u68F5\u6811\u6D88\u5931。
    try {
      if (autoLearnAndEquipSkills(skillTree, charLevel, data?.\u4EBA\u7269, data)) {
        // \u5982\u679C\u6709\u53D8\u66F4，\u4FDD\u5B58\u5230MVU
        updateMvuSkillTree(skillTree, data?.\u4EBA\u7269);
        if (skillSystemMode === 'combo') {
          comboPlan = getComboSlotPlan(data);
        }
      }
    } catch (error) {
      log.error('[Cây kỹ năng] Tự học hoặc tự trang bị thất bại, tiếp tục render cây kỹ năng:', error);
    }

    // \u66F4\u65B0SP
    $panel.find('#sp-val').text(`${totalSP - usedSP} / ${totalSP}`);
    $panel.find('.skill-mode-btn').removeClass('active');
    $panel.find(`.skill-mode-btn[data-skill-mode="${skillSystemMode}"]`).addClass('active');
    const comboCustomEnabled = !!comboPlan?.state?.custom;
    $panel.find('#combo-custom-btn')
      .toggle(skillSystemMode === 'combo')
      .toggleClass('is-custom', comboCustomEnabled)
      .text(comboCustomEnabled ? 'Tự định nghĩa chuyển nhóm' : 'Tự động chuyển nhóm');

    // ===== \u66F4\u65B0\u6280\u80FD\u69FD (\u5BF9\u8C61\u7ED3\u6784) =====
    const renderSlots = (slotSource, containerId, maxSlots, isAwakening, options = {}) => {
      const $container = $panel.find(`#${containerId}`);
      $container.empty();

      const slotEntries = Array.isArray(slotSource) ? slotSource : Object.entries(slotSource || {});
      const slotType = Object.prototype.hasOwnProperty.call(options, 'slotType')
        ? options.slotType
        : (isAwakening ? '\u89C9\u9192\u6280\u80FD\u69FD' : '\u4E3B\u52A8\u6280\u80FD\u69FD');
      const disablePicker = options.disablePicker === true;
      const wrapperClassName = typeof options.wrapperClassName === 'function'
        ? options.wrapperClassName
        : (() => options.wrapperClassName || '');
      const slotClassName = typeof options.slotClassName === 'function'
        ? options.slotClassName
        : (() => options.slotClassName || '');
      const slotMetaFactory = typeof options.slotMetaFactory === 'function'
        ? options.slotMetaFactory
        : (() => null);

      for (let i = 0; i < maxSlots; i++) {
        const entry = slotEntries[i];
        const isEmpty = !entry;
        const wrapperExtraClass = wrapperClassName(i, entry);
        const slotExtraClass = slotClassName(i, entry);
        const wrapperClass = `skill-slot-wrapper${wrapperExtraClass ? ` ${wrapperExtraClass}` : ''}`;
        const slotClass = `skill-slot ${isAwakening ? 'awakening' : ''}${slotExtraClass ? ` ${slotExtraClass}` : ''} ${isEmpty ? 'empty' : 'active'}`;
        const slotMeta = slotMetaFactory(i, entry);
        const slotMetaAttr = slotMeta ? ` data-slot-meta="${encodeSlotMeta(slotMeta)}"` : '';

        let content = '';
        let skillName = '';
        let displayName = '';

        if (!isEmpty) {
          skillName = entry[0];
          const skill = entry[1];
          // \u4ECE\u6280\u80FD\u5217\u8868\u4E2D\u83B7\u53D6\u5B8C\u6574\u6280\u80FD\u4FE1\u606F\u4EE5\u786E\u5B9A\u7C7B\u578B\u548C\u9636\u4F4D
          const fullSkillData = skillList[skillName] || {};
          const skillType = fullSkillData.\u7C7B\u578B || '\u4E3B\u52A8';
          const skillTier = fullSkillData.\u9636\u4F4D || (isAwakening ? '\u89C9\u9192\u4E00' : '\u57FA\u7840');
          const skillIconSvg = getSkillIcon(skillType, skillTier);
          const lv = skill.\u6280\u80FD\u7B49\u7EA7 || fullSkillData.\u5F53\u524D\u7B49\u7EA7 || 1;
          const placeLvBadgeOutside = slotExtraClass.includes('combo-advanced');

          // \u622A\u53D6\u6280\u80FD\u540D\u79F0\u663E\u793A（\u6700\u591A4\u4E2A\u5B57，\u8D85\u8FC7\u663E\u793A...）
          displayName = skillName.length > 4 ? skillName.substring(0, 4) + '...' : skillName;

          // \u51B7\u5374\u906E\u7F69
          const isCooling = skill.\u51B7\u5374\u4E2D === true;
          let cdOverlay = '';
          if (isCooling) {
            const TIER_CD = { '\u8FDB\u9636': 1, '\u5FC5\u6740': 2, '\u5965\u4E49': 3, '\u89C9\u9192\u4E00': 3, '\u89C9\u9192\u4E8C': 4, '\u89C9\u9192\u4E09': 5 };
            const cdCount = fullSkillData.\u51B7\u5374\u8BA1\u6570 || 0;
            const cdMax = TIER_CD[skillTier] || 1;
            const pct = Math.min(100, Math.max(0, (cdCount / cdMax) * 100));
            cdOverlay = `<div class="skill-cooldown-overlay" style="height:${pct}%"></div>`;
          }

          content = `
            <div class="skill-icon">${skillIconSvg}</div>
            ${cdOverlay}
            ${placeLvBadgeOutside ? '' : `<div class="skill-level-badge">${lv}</div>`}
          `;
        } else {
          content = `<i class="ri-add-line" style="color:#b2bec3"></i>`;
        }

        // \u4F7F\u7528wrapper\u5305\u88F9，\u540D\u79F0\u548Ctooltip\u653E\u5728wrapper\u4E0A，\u4E0D\u53D7clip-path\u5F71\u54CD
        const actionAttr = isEmpty
          ? (disablePicker ? '' : `data-action="skill-pick" data-slot-type="${slotType}"${slotMetaAttr}`)
          : `data-skill="${skillName}"${slotType ? ` data-slot-type="${slotType}"` : ''}${slotMetaAttr}`;
        $container.append(`
          <div class="${wrapperClass}" data-slot-index="${i}">
            <div class="${slotClass}" ${actionAttr}>
              ${content}
            </div>
            ${!isEmpty && slotExtraClass.includes('combo-advanced') ? `<div class="skill-level-badge">${entry[1].\u6280\u80FD\u7B49\u7EA7 || (skillList[entry[0]]?.\u5F53\u524D\u7B49\u7EA7 || 1)}</div>` : ''}
            ${!isEmpty ? `<div class="skill-slot-name">${displayName}</div>` : ''}
            ${!isEmpty ? `<div class="skill-tooltip">${skillName}</div>` : ''}
          </div>
        `);
      }
    };

    // \u68EE\u7CBE\u79CD\u989D\u5916\u6280\u80FD\u69FD
    const slotConfig = getSkillSlotConfig(data);
    const mainSlotCount = slotConfig.main;
    const awakeningSlotCount = slotConfig.awakening;
    const classicAwakeningSlotCount = slotConfig.isElf ? 3 : 2;

    if (skillSystemMode === 'combo') {
      const comboBaseEntries = [...(comboPlan?.baseSlots || [])].map((entry) => {
        if (!entry) return null;
        const skillName = entry[0];
        const treeSkill = skillList[skillName] || {};
        const activeSlot = slots.\u4E3B\u52A8\u6280\u80FD\u69FD?.[skillName];
        return [skillName, activeSlot || {
          \u540D\u79F0: skillName,
          \u7C7B\u578B: treeSkill.\u7C7B\u578B || '\u4E3B\u52A8',
          \u6280\u80FD\u7B49\u7EA7: treeSkill.\u5F53\u524D\u7B49\u7EA7 || 1,
          \u51B7\u5374\u4E2D: (treeSkill.\u51B7\u5374\u8BA1\u6570 || 0) > 0,
          \u9636\u4F4D: treeSkill.\u9636\u4F4D || '\u57FA\u7840',
          \u63CF\u8FF0: treeSkill.\u63CF\u8FF0 || '',
          \u7279\u6B8A\u6548\u679C: getSpecialEffectObj({ ...treeSkill, \u5F53\u524D\u7B49\u7EA7: treeSkill.\u5F53\u524D\u7B49\u7EA7 || 1 })
        }];
      });
      const comboAdvancedEntries = [...(comboPlan?.displaySlots || [])].map((entry) => {
        if (!entry) return null;
        const skillName = entry[0];
        const treeSkill = skillList[skillName] || {};
        const activeSlot = slots.\u4E3B\u52A8\u6280\u80FD\u69FD?.[skillName];
        return [skillName, activeSlot || {
          \u540D\u79F0: skillName,
          \u7C7B\u578B: treeSkill.\u7C7B\u578B || '\u4E3B\u52A8',
          \u6280\u80FD\u7B49\u7EA7: treeSkill.\u5F53\u524D\u7B49\u7EA7 || 1,
          \u51B7\u5374\u4E2D: (treeSkill.\u51B7\u5374\u8BA1\u6570 || 0) > 0,
          \u9636\u4F4D: treeSkill.\u9636\u4F4D || '\u8FDB\u9636',
          \u63CF\u8FF0: treeSkill.\u63CF\u8FF0 || '',
          \u7279\u6B8A\u6548\u679C: getSpecialEffectObj({ ...treeSkill, \u5F53\u524D\u7B49\u7EA7: treeSkill.\u5F53\u524D\u7B49\u7EA7 || 1 })
        }];
      });
      const comboGroupLabel = COMBO_GROUP_LABELS[getComboDisplayGroupKey(comboPlan?.state)] || 'I';
      const comboStateKey = getComboDisplayGroupKey(comboPlan?.state);
      renderSlots(comboBaseEntries, 'main-skill-slots', 6, false, {
        disablePicker: false,
        slotMetaFactory: (index) => index < 3
          ? getComboSlotMeta(comboPlan?.state, 'base', index)
          : getComboSlotMeta(comboPlan?.state, 'class', index - 3)
      });
      renderSlots(comboAdvancedEntries, 'combo-advanced-slots', 3, false, {
        disablePicker: false,
        wrapperClassName: () => `combo-group combo-group-${comboStateKey}`,
        slotClassName: () => `combo-advanced combo-advanced-${comboStateKey}`,
        slotMetaFactory: (index) => getComboSlotMeta(comboPlan?.state, 'advanced', index, comboStateKey)
      });
      renderSlots(slots.\u89C9\u9192\u6280\u80FD\u69FD, 'awakening-slots', classicAwakeningSlotCount, true);
      $panel.find('#main-skill-slots').prev('.section-title').html('<i class="ri-sword-fill"></i> Ô kỹ năng chủ chiến (6)');
      $panel.find('.combo-advanced-header').show();
      $panel.find('.combo-advanced-title').html('<i class="ri-stack-fill"></i> Nhóm kỹ năng cao cấp');
      const comboTriggerHtml = `<button type="button" class="combo-group-trigger${comboStateKey === 'ultimate' ? ' is-ultimate' : ''}" id="combo-group-trigger" title="Chuyển nhóm kỹ năng cao cấp"><span class="combo-group-trigger-badge">${comboGroupLabel}</span></button>`;
      $panel.find('#combo-advanced-slots').prepend(comboTriggerHtml);
      $panel.find('#combo-advanced-slots').show();
      $panel.find('#awakening-slots').prev('.section-title').html(`<i class="ri-blaze-fill"></i> Ô thức tỉnh/áo nghĩa (${classicAwakeningSlotCount})`);
    } else {
      renderSlots(slots.\u4E3B\u52A8\u6280\u80FD\u69FD, 'main-skill-slots', mainSlotCount, false);
      renderSlots(slots.\u89C9\u9192\u6280\u80FD\u69FD, 'awakening-slots', awakeningSlotCount, true);
      $panel.find('#main-skill-slots').prev('.section-title').html(`<i class="ri-sword-fill"></i> Ô kỹ năng chủ chiến (${mainSlotCount})`);
      $panel.find('.combo-advanced-header').hide();
      $panel.find('#combo-advanced-slots').hide().empty();
      $panel.find('#awakening-slots').prev('.section-title').html(`<i class="ri-blaze-fill"></i> Ô thức tỉnh/áo nghĩa (${awakeningSlotCount})`);
    }

    // ===== \u66F4\u65B0\u6280\u80FD\u6811 (\u53EF\u89C6\u5316\u6811\u72B6\u7ED3\u6784) =====
    const $treeBody = $panel.find('#skill-tree-body');
    $treeBody.empty()
      .addClass('skill-tree-layout'); // \u6DFB\u52A0\u4E13\u95E8\u7684\u5E03\u5C40\u7C7B

    // \u8BA1\u7B97\u88C5\u5907\u6280\u80FD\u7B49\u7EA7\u52A0\u6210
    const \u88C5\u5907\u5217\u8868 = data?.\u4EBA\u7269?.\u88C5\u5907\u5217\u8868 || {};
    const equipBonuses = collectAllEquipBonuses(\u88C5\u5907\u5217\u8868);

    // \u6309\u9636\u4F4D\u5206\u7EC4。\u517C\u5BB9\u6280\u80FD\u7F3A\u5C11“\u540D\u79F0”、\u7A7A\u6761\u76EE\u4EE5\u53CA\u65E7\u7248 Tier1/\u89C9\u91921 \u7B49\u9636\u4F4D\u5199\u6CD5。
    const groupedSkills = {};
    Object.entries(skillList).forEach(([skillKey, rawSkill]) => {
      if (!rawSkill || typeof rawSkill !== 'object' || Array.isArray(rawSkill)) {
        log.warn(`[Cây kỹ năng] Bỏ qua mục kỹ năng không thể render: ${skillKey}`);
        return;
      }
      const skillName = String(rawSkill.\u540D\u79F0 || skillKey || '').trim();
      if (!skillName) {
        log.warn('[Cây kỹ năng] Bỏ qua mục kỹ năng thiếu tên');
        return;
      }
      const tier = normalizeSkillTierKey(rawSkill.\u9636\u4F4D) || '\u57FA\u7840';
      const skill = { ...rawSkill, \u540D\u79F0: skillName, \u9636\u4F4D: tier };
      if (!groupedSkills[tier]) groupedSkills[tier] = [];
      groupedSkills[tier].push(skill);
    });

    // \u6807\u51C6\u9636\u4F4D\u4F18\u5148；\u672A\u8BC6\u522B\u7684\u81EA\u5B9A\u4E49\u9636\u4F4D\u8FFD\u52A0\u663E\u793A，\u907F\u514D\u6570\u636E\u5B58\u5728\u4F46\u6574\u68F5\u6811\u4E3A\u7A7A。
    const canonicalTierOrder = ['\u57FA\u7840', '\u8F6C\u804C', '\u8FDB\u9636', '\u5FC5\u6740', '\u5965\u4E49', '\u89C9\u9192\u4E00', '\u89C9\u9192\u4E8C', '\u89C9\u9192\u4E09'];
    const extraTierOrder = Object.keys(groupedSkills).filter(tier => !canonicalTierOrder.includes(tier));
    const tierOrder = [...canonicalTierOrder, ...extraTierOrder];
    let renderedRowCount = 0;

    tierOrder.forEach((tier, index) => {
      const skills = groupedSkills[tier];
      if (!skills || skills.length === 0) return;

      const tierConfig = TIER_CONFIG[tier];
      const tierName = TIER_NAME_MAP[tier] || tier;
      const isAwakening = tier.includes('\u89C9\u9192');
      const tierUnlocked = charLevel >= (tierConfig?.\u4E60\u5F97\u7B49\u7EA7 || 1);

      // \u6784\u5EFA\u8BE5\u884C\u7684\u6280\u80FD\u8282\u70B9
      const skillNodes = skills.map((skill, skIdx) => {
        const isLearned = (skill.\u5F53\u524D\u7B49\u7EA7 || 0) > 0;
        const isUnlocked = isSkillUnlocked(skill, charLevel);
        const isPinned = isSkillNodeLocked(className, skill.\u9636\u4F4D || tier, skill.\u540D\u79F0);
        // \u72B6\u6001\u7C7B：locked(\u672A\u89E3\u9501) / not-learned(\u5DF2\u89E3\u9501\u672A\u5B66\u4E60) / learned(\u5DF2\u5B66\u4E60)
        let statusClass = 'locked';
        if (isUnlocked) {
          statusClass = isLearned ? 'learned' : 'not-learned';
        }

        // \u89C9\u9192\u6280\u80FD\u7528\u5706\u5F62
        const shapeClass = isAwakening ? 'node-awakening' : 'node-standard';

        // \u83B7\u53D6 SVG \u56FE\u6807
        const skillIconSvg = getSkillIcon(skill.\u7C7B\u578B, skill.\u9636\u4F4D);

        // \u662F\u5426\u88C5\u5907\u5C0F\u89D2\u6807（\u4ECE\u6280\u80FD\u69FD\u5B9E\u9645\u6570\u636E\u5224\u65AD）
        const equipBadge = (slots.\u4E3B\u52A8\u6280\u80FD\u69FD?.[skill.\u540D\u79F0] || slots.\u89C9\u9192\u6280\u80FD\u69FD?.[skill.\u540D\u79F0])
          ? `<div class="node-equip-badge"><i class="ri-check-line"></i></div>` : '';

        const maxLevel = tierConfig?.\u7B49\u7EA7\u4E0A\u9650 || 1;
        const currentLevel = skill.\u5F53\u524D\u7B49\u7EA7 || 0;
        // \u88C5\u5907\u52A0\u6210\u540E\u7684\u663E\u793A\u7B49\u7EA7（\u89C9\u9192\u6280\u80FD\u4E0A\u96503）
        const tierBonus = equipBonuses[tier] || 0;
        const rawDisplayLevel = currentLevel + (isLearned ? tierBonus : 0);
        const displayLevel = isAwakening ? Math.min(rawDisplayLevel, 3) : rawDisplayLevel;

        // Chỉ dịch nhãn hiển thị; data-skill vẫn giữ tên nội bộ để tra đúng cây kỹ năng.
        const skillDisplayName = translateStatusBarRuntimeText(skill.\u540D\u79F0 || '');
        const displayName = skillDisplayName.length > 4
          ? skillDisplayName.substring(0, 4) + '...'
          : skillDisplayName;

        // \u7B49\u7EA7\u663E\u793A：\u6709\u88C5\u5907\u52A0\u6210\u65F6\u7528\u7EFF\u8272\u6807\u6CE8
        const levelText = isUnlocked
          ? (tierBonus > 0 && isLearned
            ? `<span style="color:#2ecc71">${displayLevel}</span>`
            : `${currentLevel}`)
          : '🔒';
        const lockBtnTitle = isPinned ? 'Hủy khóa kỹ năng (lần sinh sau có thể thay thế)' : 'Khóa kỹ năng (lần sinh sau sẽ giữ lại)';
        const lockBtnIcon = isPinned ? 'ri-lock-fill' : 'ri-lock-unlock-line';
        return `
              <div class="skill-node ${statusClass} ${shapeClass} ${isPinned ? 'node-pinned' : ''}" data-skill="${escapeFusionText(skill.\u540D\u79F0)}" data-skill-tier="${escapeFusionText(skill.\u9636\u4F4D || tier)}">
                <button type="button" class="skill-lock-btn ${isPinned ? 'locked' : ''}" title="${escapeFusionText(lockBtnTitle)}">
                  <i class="${lockBtnIcon}"></i>
                </button>
                <div class="node-icon">${skillIconSvg}</div>
                <div class="node-level">${levelText}</div>
                ${equipBadge}
                <div class="node-name">${escapeFusionText(displayName)}</div>
                <div class="skill-tooltip">${escapeFusionText(skillDisplayName)} (Lv.${displayLevel}/${maxLevel}${tierBonus > 0 && isLearned ? ` [+${tierBonus}]` : ''})</div>
              </div>
            `;
      }).join('');

      // \u8FDE\u63A5\u7EBF (\u9664\u4E86\u7B2C\u4E00\u884C)
      let connectorHtml = '';
      if (renderedRowCount > 0) {
        connectorHtml = `<div class="tier-connector ${tierUnlocked ? '' : 'locked'}"></div>`;
      }

      const tierLockIcon = tierUnlocked ? '' : `<i class="ri-lock-line" style="margin-left:4px;color:#b2bec3;"></i>`;

      $treeBody.append(`
          <div class="tree-row-wrapper ${tierUnlocked ? '' : 'tier-locked'}">
            ${connectorHtml}
            <div class="tier-label">${translateStatusBarRuntimeText(tierName)} ${tierLockIcon}</div>
            <div class="tier-row" style="align-items: center;">
              ${skillNodes}
            </div>
          </div>
        `);
      renderedRowCount += 1;
    });

    if (renderedRowCount === 0) {
      $treeBody.html('<div style="padding:32px 16px;text-align:center;color:var(--text-sub,#888);"><i class="ri-node-tree" style="font-size:28px;display:block;margin-bottom:8px;"></i>Chưa có dữ liệu cây kỹ năng có thể hiển thị</div>');
    }
  };

  /**
   * \u83B7\u53D6\u6280\u80FD\u5BF9\u5E94\u7684 SVG \u56FE\u6807 HTML (\u901A\u7528\u7248 - \u57FA\u4E8E\u7C7B\u578B\u548C\u9636\u4F4D)
   * @param {string} type - \u6280\u80FD\u7C7B\u578B
   * @param {string} tier - \u6280\u80FD\u9636\u4F4D
   * @returns {string} - SVG HTML \u5B57\u7B26\u4E32
   */
  const getSkillIcon = (type, tier) => {
    return SkillIcons.icon(type, tier);
  };

  /**
   * \u83B7\u53D6\u6280\u80FD\u8BE6\u60C5\u5C55\u793A\u6570\u636E
   * \u89C4\u5219：
   * 1. \u5DF2\u88C5\u5907\u6280\u80FD\u4F18\u5148\u8BFB\u53D6 MVU \u6280\u80FD\u69FD\u4E2D\u7684\u8FD0\u884C\u65F6\u500D\u7387/\u7B49\u7EA7
   * 2. \u672A\u88C5\u5907\u6280\u80FD\u53EA\u4F7F\u7528\u6280\u80FD\u6811\u57FA\u7840\u6570\u636E，\u500D\u7387\u7531\u7406\u8BBA\u503C\u515C\u5E95\u663E\u793A
   */
  const getSkillDisplayData = (data, skillName) => {
    const skills = data?.\u4EBA\u7269?.\u6280\u80FD\u6811?.\u6280\u80FD\u5217\u8868 || {};
    const allSlots = {
      ...(data?.\u4EBA\u7269?.\u4E3B\u52A8\u6280\u80FD\u69FD || {}),
      ...(data?.\u4EBA\u7269?.\u89C9\u9192\u6280\u80FD\u69FD || {})
    };

    const skillData = skills[skillName];
    if (!skillData) return null;

    const slotData = allSlots[skillName];
    return slotData ? { ...skillData, ...slotData } : skillData;
  };


  // ==================== \u7279\u8D28\u9875\u9762\u72EC\u7ACB\u89C6\u56FE ====================
  const getTraitTags = (value) => {
    if (!value || typeof value === 'string') return ['Tích cực'];
    if (Array.isArray(value.\u6807\u7B7E) && value.\u6807\u7B7E.length > 0) return value.\u6807\u7B7E;
    if (Array.isArray(value['Nhãn']) && value['Nhãn'].length > 0) return value['Nhãn'];
    // \u517C\u5BB9\u65E7\u6570\u636E
    if (value.\u7C7B\u578B) return [value.\u7C7B\u578B];
    return ['Tích cực'];
  };

  const getTraitPrimaryTag = (tags) => {
    const priority = ['Tiêu cực', 'Hỗn hợp', 'Kỹ năng sống', 'Tích cực', '\u8D1F\u9762', '\u6DF7\u5408', '\u751F\u6D3B\u6280\u80FD', '\u6B63\u9762'];
    for (const p of priority) {
      if (tags.includes(p)) return p;
    }
    return tags[0] || 'Tích cực';
  };

  const tagStyleMap = {
    'Tích cực': { cls: 'tag-positive', color: '#2d6a4f' },
    'Tiêu cực': { cls: 'tag-negative', color: '#c0392b' },
    'Tai ương': { cls: 'tag-negative', color: '#c0392b' },
    'Hỗn hợp': { cls: 'tag-neutral', color: '#d4a853' },
    'Kỹ năng sống': { cls: 'tag-lifeskill', color: '#0984e3' },
    '\u6B63\u9762': { cls: 'tag-positive', color: '#2d6a4f' },
    '\u8D1F\u9762': { cls: 'tag-negative', color: '#c0392b' },
    '\u707E\u5384': { cls: 'tag-negative', color: '#c0392b' },
    '\u6DF7\u5408': { cls: 'tag-neutral', color: '#d4a853' },
    '\u751F\u6D3B\u6280\u80FD': { cls: 'tag-lifeskill', color: '#0984e3' },
  };
  const defaultTagStyle = { cls: 'tag-extra', color: '#636e72' };
  const traitTagDisplayMap = {
    '\u6B63\u9762': 'Tích cực',
    '\u8D1F\u9762': 'Tiêu cực',
    '\u707E\u5384': 'Tai ương',
    '\u6DF7\u5408': 'Hỗn hợp',
    '\u751F\u6D3B\u6280\u80FD': 'Kỹ năng sống'
  };
  const getTraitTagDisplayName = (tag) => traitTagDisplayMap[tag] || tag;

  const updateTraitsPageUI = () => {
    const { $ } = getCore();
    const $panel = $(`#${SCRIPT_ID}-panel`);
    const data = fetchLatestMvuData();
    const \u4EBA\u7269 = data?.\u4EBA\u7269 || {};
    const \u7279\u8D28 = \u4EBA\u7269.\u7279\u8D28 || {};
    const level = parseInt(\u4EBA\u7269.\u7B49\u7EA7) || 1;
    const currentRP = parseInt(\u4EBA\u7269.RP) || 0;
    const extraSlots = parseInt(\u4EBA\u7269.\u989D\u5916\u7279\u8D28\u69FD) || 0;

    // RP
    $panel.find('#traits-rp-val').text(currentRP);
    const wild = isHardcoreMode(data);
    $panel.find('#traits-page-shop-btn, #traits-page-equip-shop-btn').toggle(!wild);
    $panel.find('#traits-page-wild-btn').toggle(wild);

    // \u69FD\u4F4D\u4FE1\u606F
    const nonNegCount = Object.entries(\u7279\u8D28).filter(([k, v]) => isSlotOccupying(k, v)).length;
    const totalSlots = 3 + Math.floor(level / 10) + extraSlots;
    const freeSlots = Math.max(0, totalSlots - nonNegCount);
    $panel.find('#traits-slot-info').html(
      `<i class="ri-layout-grid-line"></i> Ô đặc chất <b>${nonNegCount}</b>/${totalSlots}` +
      (freeSlots > 0 ? `<span style="color:#2d6a4f; margin-left:8px;">(còn trống ${freeSlots})</span>` : '<span style="color:#c0392b; margin-left:8px;">(đã đầy)</span>')
    );

    // \u7279\u8D28\u5217\u8868
    const $list = $panel.find('#traits-page-list');
    $list.empty();
    if (wild) $panel.find('#traits-slot-info').text('Ưu tiên hiển thị mục khớp với Sổ bài. Sau khi nhận thẻ trang bị sẽ tiêu hao thẻ và đưa vào hòm trang bị.');
    const entries = [
      ...Object.entries(\u7279\u8D28).map(([name, value]) => [name, value, false]),
      ...(wild ? Object.entries(\u4EBA\u7269.\u707E\u5384 || {}).map(([name, value]) =>
        [name, { ...value, \u6807\u7B7E: ['Tai ương'] }, true]) : [])
    ];
    if (entries.length === 0) {
      $list.html('<div class="traits-empty"><i class="ri-ghost-line"></i> Chưa có đặc chất</div>');
      return;
    }

    entries.forEach(([name, value, isDoom]) => {
      const desc = typeof value === 'string' ? value : (value?.\u63CF\u8FF0 || value?.['Mô tả'] || '');
      const tags = getTraitTags(value);
      const primary = getTraitPrimaryTag(tags);
      const { cls: primaryCls } = tagStyleMap[primary] || defaultTagStyle;

      const tagsHtml = tags.map(t => {
        const s = tagStyleMap[t] || defaultTagStyle;
        return `<span class="trait-tag ${s.cls}">${getTraitTagDisplayName(t)}</span>`;
      }).join('');

      $list.append(`
        <div class="trait-card-v2 trait-collapsed ${primaryCls}${isDoom ? ' trait-doom' : ''}" role="button" tabindex="0"
             aria-expanded="false" title="Bấm để xem chi tiết">
          <div class="trait-card-v2-top">
            <span class="trait-card-v2-name">${escapeFusionText(getTraitDisplayName(name))}</span>
            <div class="trait-card-v2-tags">${tagsHtml}</div>
            <i class="trait-expand-icon ri-arrow-down-s-line" aria-hidden="true"></i>
          </div>
          <div class="trait-card-v2-desc">${escapeFusionText(desc)}</div>
        </div>
      `);
    });
  };

  // \u4EEA\u8868\u76D8\u7279\u8D28\u6458\u8981（\u7B80\u6D01\u7248）
  const updateTraitsSummary = (data) => {
    const { $ } = getCore();
    const $panel = $(`#${SCRIPT_ID}-panel`);
    const \u4EBA\u7269 = data?.\u4EBA\u7269 || {};
    const \u7279\u8D28 = \u4EBA\u7269.\u7279\u8D28 || {};
    const $summary = $panel.find('#traits-summary');
    $summary.empty();

    const entries = Object.entries(\u7279\u8D28);
    if (entries.length === 0) {
      $summary.html('<div class="traits-empty"><i class="ri-ghost-line"></i> Chưa có đặc chất</div>');
      return;
    }

    const chips = entries.map(([name, value]) => {
      const tags = getTraitTags(value);
      const primary = getTraitPrimaryTag(tags);
      const { cls } = tagStyleMap[primary] || defaultTagStyle;
      return `<span class="trait-chip ${cls}">${getTraitDisplayName(name)}</span>`;
    }).join('');

    $summary.html(`<div class="trait-chips-row">${chips}</div>`);
  };

  /**
   * \u5237\u65B0\u72B6\u6001\u680F\u6570\u636E
   */
  const refreshStatusBar = () => {
    const data = fetchLatestMvuData();
    if (Object.keys(data).length > 0) {
      if (data?.\u4EBA\u7269?.\u6280\u80FD\u6811) {
        syncSkillSlots(data.\u4EBA\u7269.\u6280\u80FD\u6811, data.\u4EBA\u7269, data);
      }
      updateStatusBarUI(data);
      // \u5982\u679C\u7279\u8D28\u9875\u9762\u5F53\u524D\u53EF\u89C1，\u540C\u6B65\u66F4\u65B0
      const { $ } = getCore();
      if ($(`#${SCRIPT_ID}-panel #view-traits`).hasClass('active')) {
        updateTraitsPageUI();
      }
      localizeStatusBarDom();
    }
  };

  // \u6CE8\u5165\u6837\u5F0F - \u5B8C\u5168\u590D\u7528\u539F\u7248\u72B6\u6001\u680F.html\u7684CSS
  const injectStyles = () => {
    const { $ } = getCore();
    if ($(`#${SCRIPT_ID}-styles`).length) return;

    $("head").append(`<style id="${SCRIPT_ID}-styles">
/* ========== \u60AC\u6D6E\u7403\u6837\u5F0F - \u5B8C\u5168\u590D\u7528AppleStyle-Star\u7684Brushed Metal ========== */
#${SCRIPT_ID}-toggle {
    position: fixed !important;
    top: 10px !important;
    left: 10px !important;
    bottom: auto !important;
    right: auto !important;
    width: 60px;
    height: 60px;
    border-radius: 50%;
    background: linear-gradient(135deg, #e3e3e3 0%, #c4c4c4 100%);
    border: 1px solid #d4d4d4;
    box-shadow: 0 4px 6px rgba(0, 0, 0, 0.05), 0 10px 15px rgba(0, 0, 0, 0.03);
    cursor: pointer;
    z-index: 2147483641;
    display: none !important;
    align-items: center;
    justify-content: center;
    transition: all 0.4s cubic-bezier(0.25, 0.1, 0.25, 1);
    user-select: none;
    -webkit-user-select: none;
    touch-action: none;
}
#${SCRIPT_ID}-toggle:hover {
    transform: translateY(-5px);
    background: linear-gradient(135deg, #f0f0f0 0%, #dcdcdc 100%);
    box-shadow: 0 10px 20px rgba(0, 0, 0, 0.08), 0 20px 30px rgba(0, 0, 0, 0.06);
}
#${SCRIPT_ID}-toggle:active {
    transform: scale(0.96);
    box-shadow: 0 4px 10px rgba(0, 0, 0, 0.1);
    transition-duration: 0.1s;
}
#${SCRIPT_ID}-toggle.is-dragging {
    transition: none !important;
    transform: none !important;
}
#${SCRIPT_ID}-toggle .star-container {
    width: 85%;
    height: 85%;
    position: relative;
    display: flex;
    align-items: center;
    justify-content: center;
    transition: transform 0.4s cubic-bezier(0.34, 1.56, 0.64, 1);
}
#${SCRIPT_ID}-toggle .icon-svg {
    width: 100%;
    height: 100%;
    overflow: visible;
    display: block;
}
#${SCRIPT_ID}-toggle .star-layer {
    fill: none;
    stroke-linecap: round;
    stroke-linejoin: round;
    transition: all 0.4s ease;
    transform-box: view-box;
    transform-origin: 50px 50px;
}
#${SCRIPT_ID}-toggle .base-layer {
    stroke: #666;
    stroke-width: 2;
    opacity: 0.7;
}
#${SCRIPT_ID}-toggle .layer-1 {
    stroke: #555;
    stroke-width: 2;
    stroke-dasharray: 100 400;
    stroke-dashoffset: 0;
    opacity: 0.8;
    animation: ${SCRIPT_ID}-metalDraw 6s linear infinite;
}
#${SCRIPT_ID}-toggle .layer-2 {
    stroke: #999;
    stroke-width: 1.5;
    stroke-dashoffset: 0;
    animation: ${SCRIPT_ID}-metalDraw 6s linear infinite reverse;
}
@keyframes ${SCRIPT_ID}-metalDraw {
    from { stroke-dashoffset: 500; }
    to { stroke-dashoffset: 0; }
}
#${SCRIPT_ID}-toggle .center-circle {
    fill: none;
    stroke: #777;
    stroke-width: 1.5;
}

/* ========== \u9762\u677F\u5BB9\u5668 ========== */
#${SCRIPT_ID}-panel {
    position: fixed;
    top: 0;
    left: 0;
    right: 0;
    bottom: 0;
    z-index: 2147483642;
    display: none;
    justify-content: center;
    align-items: center;
    background: rgba(0, 0, 0, 0.3);
    backdrop-filter: blur(5px);
    -webkit-backdrop-filter: blur(5px);
}
#${SCRIPT_ID}-panel.visible {
    display: flex;
}
#${SCRIPT_ID}-panel[data-fit-viewport] {
    inset: auto;
    top: var(--status-viewport-y, 0px);
    left: var(--status-viewport-x, 0px);
    width: var(--status-viewport-width, 100vw);
    height: var(--status-viewport-height, 100vh);
    box-sizing: border-box;
    max-width: none;
    max-height: none;
    margin: 0;
    padding: 0;
    border: 0;
}
#${SCRIPT_ID}-panel .close-btn {
    position: absolute;
    top: 12px;
    right: 12px;
    width: 38px;
    height: 38px;
    border-radius: 50%;
    background: rgba(0, 0, 0, 0.45);
    border: 1.5px solid rgba(255, 255, 255, 0.3);
    cursor: pointer;
    display: flex;
    align-items: center;
    justify-content: center;
    font-size: 20px;
    color: #fff;
    z-index: 200;
    transition: all 0.2s;
    box-shadow: 0 2px 8px rgba(0, 0, 0, 0.25);
}
#${SCRIPT_ID}-panel .close-btn:hover {
    background: rgba(233, 69, 96, 0.8);
    border-color: rgba(255, 255, 255, 0.5);
    color: #fff;
    transform: rotate(90deg);
}
/* ========== \u4EE5\u4E0B\u5B8C\u5168\u590D\u7528\u539F\u7248\u72B6\u6001\u680F.html\u7684CSS ========== */
#${SCRIPT_ID}-panel #${SCRIPT_ID}-app-frame {
    --bg-color: #F4F5F7;
    --card-bg: #FFFFFF;
    --primary: #3B4259;
    --accent: #6C5CE7;
    --accent-light: #A29BFE;
    --gold: #D4AF37;
    --danger: #e94560;
    --text-main: #2D3436;
    --text-sub: #636E72;
    --shadow-soft: 0 8px 30px rgba(0, 0, 0, 0.04);
    --shadow-hover: 0 10px 40px rgba(108, 92, 231, 0.15);
    --font-serif: 'Libre Baskerville', serif;
    --font-tech: 'Rajdhani', sans-serif;
}
#${SCRIPT_ID}-panel[data-theme="dark"] {
    --status-card-brightness: 0.82;
    --status-card-saturation: 0.92;
}
#${SCRIPT_ID}-panel[data-theme="classic-dark"] {
    --status-card-brightness: 0.86;
    --status-card-saturation: 0.94;
}
#${SCRIPT_ID}-panel #${SCRIPT_ID}-app-frame * {
    box-sizing: border-box;
    -webkit-tap-highlight-color: transparent;
    text-shadow: none !important;
}
#${SCRIPT_ID}-panel #${SCRIPT_ID}-app-frame {
    position: absolute;
    top: 0;
    left: 0;
    right: 0;
    bottom: 0;
    display: flex;
    flex-direction: column;
    overflow: hidden;
    color: var(--text-main);
    font-family: var(--font-tech);
    background-color: var(--bg-color);
    filter: brightness(var(--status-card-brightness, 1)) saturate(var(--status-card-saturation, 1));
    transition: background-color 0.28s ease, filter 0.28s ease;
}
#${SCRIPT_ID}-panel[data-fit-viewport] #${SCRIPT_ID}-app-frame {
    position: relative;
    inset: auto;
    width: 100%;
    height: 100%;
    min-width: 0;
    min-height: 0;
}
#${SCRIPT_ID}-panel[data-fit-viewport] .close-btn {
    top: max(12px, env(safe-area-inset-top));
    right: max(12px, env(safe-area-inset-right));
}
@media (min-width: 600px) {
    #${SCRIPT_ID}-panel:not([data-fit-viewport]) #${SCRIPT_ID}-app-frame {
        position: relative;
        top: auto;
        left: auto;
        right: auto;
        bottom: auto;
        width: min(420px, 92vw);
        height: min(840px, 90vh);
        max-height: 90vh;
        border-radius: 28px;
        box-shadow: 0 20px 60px rgba(0, 0, 0, 0.18);
    }
    #${SCRIPT_ID}-panel:not([data-fit-viewport]) .close-btn {
        top: max(14px, calc(50vh - min(420px, 45vh)));
        right: max(14px, calc(50vw - min(210px, 46vw) - 48px));
    }
}
#${SCRIPT_ID}-panel header {
    padding: 35px 20px 15px;
    box-shadow: var(--shadow-soft);
    z-index: 10;
    position: relative;
    overflow: hidden;
    z-index: 10;
    position: relative;
    overflow: hidden;
    background: url('${HEADER_BG_URL}') no-repeat center center;
    background-size: cover;
    padding: 20px 15px 10px; /* Reduced header padding */
}
#${SCRIPT_ID}-panel header::before {
    content: '';
    position: absolute;
    top: 0;
    left: 0;
    width: 100%;
    height: 100%;
    background: linear-gradient(to bottom, rgba(255,255,255,0.1) 0%, rgba(244,245,247,0.8) 90%, rgba(244,245,247,1) 100%);
    z-index: 0;
    pointer-events: none;
}
#${SCRIPT_ID}-panel header > * {
    position: relative;
    z-index: 1;

}
#${SCRIPT_ID}-panel .char-header {
    display: flex;
    justify-content: flex-start;
    align-items: center;
    background: transparent;
    padding: 0;
    border: none;
    box-shadow: none;
    backdrop-filter: none;
}
#${SCRIPT_ID}-panel .header-card-glass {
    position: relative; /* For absolute positioning of badge */
    /* overflow: hidden; */ /* Optional: Clip badge if it exceeds corners, but might cut shadows */
    background: rgba(255, 255, 255, 0.75);
    padding: 12px 14px;
    border-radius: 20px;
    backdrop-filter: blur(20px);
    -webkit-backdrop-filter: blur(20px);
    border: 1px solid rgba(255, 255, 255, 0.5);
    box-shadow: 0 8px 32px rgba(31, 38, 135, 0.1);
    display: flex;
    flex-direction: column;
    gap: 6px;
    min-height: 120px; /* Ensure minimum height for badge */
}
#${SCRIPT_ID}-panel .char-left {
    display: flex;
    align-items: center;
    gap: 10px;
    margin-left: 4px;
}
#${SCRIPT_ID}-panel .vitals-section {
    margin-top: 2px; /* Minimal margin */
    display: flex;
    align-items: flex-start;
    gap: 12px;
    background: transparent;
    padding: 0;
    border: none;
    box-shadow: none;
    backdrop-filter: none;
}
#${SCRIPT_ID}-panel .exp-section {
    margin-top: 2px; /* Minimal margin */
    background: transparent;
    padding: 0;
    border: none;
    box-shadow: none;
    backdrop-filter: none;
}
#${SCRIPT_ID}-panel .avatar {
    width: 56px;
    height: 56px;
    background: linear-gradient(135deg, #f0f0f0, #e8e8e8);
    clip-path: polygon(15% 0, 100% 0, 100% 85%, 85% 100%, 0 100%, 0 15%);
    overflow: hidden;
    display: flex;
    align-items: center;
    justify-content: center;
    flex-shrink: 0;
    position: relative;
    box-shadow: 0 4px 15px rgba(0, 0, 0, 0.1), 0 0 0 2px rgba(255,255,255,0.6); /* Added ring glow */
}
#${SCRIPT_ID}-panel .avatar::before {
    content: '';
    position: absolute;
    inset: 2px;
    background: #fff;
    clip-path: polygon(15% 0, 100% 0, 100% 85%, 85% 100%, 0 100%, 0 15%);
}
#${SCRIPT_ID}-panel .avatar img {
    width: 100%;
    height: 100%;
    object-fit: cover;
    position: relative;
    z-index: 1;
}
#${SCRIPT_ID}-panel .avatar-placeholder {
    color: var(--text-sub);
    font-size: 0.6rem;
    position: relative;
    z-index: 1;
}
#${SCRIPT_ID}-panel .char-details h1 {
    font-family: var(--font-serif);
    font-size: 1.5rem;
    margin: 0;
    color: var(--primary);
    font-style: normal;
    text-shadow: 0 2px 10px rgba(255, 255, 255, 0.8), 0 0 2px rgba(255,255,255,0.5); /* Enhance contrast */
}
#${SCRIPT_ID}-panel .char-details .class-tag {
    display: inline-block;
    background: rgba(45, 52, 54, 0.8);
    color: #fff;
    padding: 2px 10px;
    font-size: 0.65rem;
    border-radius: 12px; /* Pill shape */
    transform: none; /* Remove skew */
    margin-top: 4px;
    letter-spacing: 0.5px;
    border: 1px solid rgba(255,255,255,0.2);
    box-shadow: 0 2px 5px rgba(0,0,0,0.1);
    backdrop-filter: blur(4px);
}
#${SCRIPT_ID}-panel .header-right-group {
    display: flex;
    align-items: center;
    gap: 8px;
}
#${SCRIPT_ID}-panel .char-details .class-tag span {
    display: block;
    transform: none;
    font-weight: 600;
}
#${SCRIPT_ID}-panel .level-badge {
    display: none;
}
/* \u53F3\u4FA7\u4FE1\u606F\u533A - \u5782\u76F4\u5E03\u5C40 */
#${SCRIPT_ID}-panel .header-right-info {
    position: absolute;
    top: 12px;
    right: 24px;
    display: flex;
    flex-direction: column;
    align-items: flex-end;
    gap: 30px;
    z-index: 5;
}
#${SCRIPT_ID}-panel .world-info-block {
    display: flex;
    flex-direction: column;
    align-items: flex-end;
    gap: 3px;
}
#${SCRIPT_ID}-panel .world-info-row {
    display: flex;
    align-items: center;
    gap: 4px;
    font-size: 0.68rem;
    font-family: var(--font-tech);
    color: #2D3436;
    font-weight: 500;
    opacity: 0.85;
}
#${SCRIPT_ID}-panel .world-info-row i {
    font-size: 0.78rem;
    opacity: 0.6;
}
#${SCRIPT_ID}-panel .world-info-row .world-location {
    max-width: 80px;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
}

/* \u68CB\u5B50\u6536\u96C6\u5FBD\u7AE0 */
#${SCRIPT_ID}-panel .collection-badge {
    display: flex;
    flex-direction: column;
    align-items: center;
    gap: 10px;
    pointer-events: auto;
    cursor: pointer;
    transition: transform 0.2s, opacity 0.2s;
}
#${SCRIPT_ID}-panel .collection-badge:hover {
    transform: scale(1.05);
}
#${SCRIPT_ID}-panel .collection-badge:active {
    transform: scale(0.95);
    opacity: 0.8;
}
/* \u68CB\u5B50\u56FE\u6807 */
#${SCRIPT_ID}-panel .collection-badge .chess-icon {
    width: 28px;
    height: 28px;
    color: #2D3436;
    filter: drop-shadow(0 1px 2px rgba(0, 0, 0, 0.1));
}
/* \u8FDB\u5EA6\u6587\u5B57 */
#${SCRIPT_ID}-panel .collection-badge .pill-text {
    font-size: 0.8rem;
    font-family: var(--font-tech);
    font-weight: 700;
    color: #2D3436;
    line-height: 1;
}
#${SCRIPT_ID}-panel .collection-progress-pill {
    display: none;
}

/* \u526F\u672C\u5377\u8F74\u5FBD\u7AE0（\u5C60\u9F99\u4E0E\u90FD\u5E02\u65E5\u5E38，\u5360\u7528\u672B\u65E5\u65F6\u949F\u5BF9\u5E94\u4F4D\u7F6E） */
#${SCRIPT_ID}-panel .scenario-scroll-badge { display:flex; flex-direction:column; align-items:center; gap:2px; margin-left:auto; pointer-events:auto; cursor:pointer; color:#40556f; transition:transform .2s,opacity .2s,color .2s; }
#${SCRIPT_ID}-panel .scenario-scroll-badge:hover { transform:scale(1.06); color:#6c5ce7; }
#${SCRIPT_ID}-panel .scenario-scroll-badge:active { transform:scale(.95); opacity:.8; }
#${SCRIPT_ID}-panel .scenario-scroll-badge.has-running { color:#c05e3c; }
#${SCRIPT_ID}-panel .scenario-scroll-badge .scenario-scroll-icon { width:34px; height:34px; display:grid; place-items:center; font-size:30px; line-height:1; filter:drop-shadow(0 1px 2px rgba(0,0,0,.12)); }
#${SCRIPT_ID}-panel .scenario-scroll-badge .scenario-scroll-count { font-size:.65rem; font-family:var(--font-tech); letter-spacing:.3px; font-weight:700; line-height:1; color:currentColor; text-shadow:0 0 2px rgba(255,255,255,.85); }

/* \u672B\u65E5\u65F6\u949F\u5FBD\u7AE0（\u4E0EARMOR\u540C\u884C、\u9876\u90E8\u5BF9\u9F50，\u9760\u6700\u53F3） */
#${SCRIPT_ID}-panel .doom-clock-badge {
    display: flex;
    flex-direction: column;
    align-items: center;
    gap: 2px;
    margin-left: auto;
    pointer-events: auto;
    cursor: pointer;
    transition: transform 0.2s, opacity 0.2s;
}
#${SCRIPT_ID}-panel .doom-clock-badge:hover { transform: scale(1.05); }
#${SCRIPT_ID}-panel .doom-clock-badge:active { transform: scale(0.95); opacity: 0.8; }
#${SCRIPT_ID}-panel .doom-clock-badge .doom-clock-svg {
    width: 34px;
    height: 34px;
    filter: drop-shadow(0 1px 2px rgba(0, 0, 0, 0.1));
}
#${SCRIPT_ID}-panel .doom-clock-badge .doom-hand { transition: transform 0.6s ease, stroke 0.4s; }
#${SCRIPT_ID}-panel .doom-clock-badge .doom-face { transition: stroke 0.4s; }
#${SCRIPT_ID}-panel .doom-clock-badge .doom-text {
    font-size: 0.65rem;
    font-family: var(--font-tech);
    letter-spacing: 0.5px;
    font-weight: 700;
    line-height: 1;
    color: #2d3436;
    text-shadow: 0 0 2px rgba(255,255,255,0.8);
}
#${SCRIPT_ID}-panel .hp-container {
    flex: 0 0 auto;
    width: 130px;
}
#${SCRIPT_ID}-panel .hp-label {
    font-size: 0.7rem;
    text-transform: uppercase;
    letter-spacing: 1px;
    color: #2d3436; /* Darker text */
    margin-bottom: 4px;
    font-weight: 700;
    text-shadow: 0 0 2px rgba(255,255,255,0.8);

}
#${SCRIPT_ID}-panel .hp-bar-bg {
    height: 5px;
    background: #e0e0e0;
    border-radius: 3px;
    overflow: hidden;
}
#${SCRIPT_ID}-panel .hp-bar-fill {
    height: 100%;
    width: 85%;
    background: linear-gradient(90deg, #ff6b6b, var(--danger));
    border-radius: 3px;
    transition: width 0.5s cubic-bezier(0.34, 1.56, 0.64, 1);
}
#${SCRIPT_ID}-panel .hp-text {
    display: flex;
    gap: 3px;
    align-items: baseline;
    margin-top: 2px;
}
#${SCRIPT_ID}-panel .hp-current {
    font-family: var(--font-tech);
    font-weight: 700;
    font-size: 0.9rem;
    color: var(--danger);
}
#${SCRIPT_ID}-panel .hp-max {
    font-size: 0.7rem;
    color: var(--text-sub);
}
#${SCRIPT_ID}-panel .hp-bar-bg {
    position: relative;
}
#${SCRIPT_ID}-panel .hp-bar-shield {
    position: absolute;
    top: 0;
    height: 100%;
    background: linear-gradient(90deg, #74b9ff, #0984e3);
    border-radius: 0 3px 3px 0;
    transition: width 0.5s cubic-bezier(0.34, 1.56, 0.64, 1);
    opacity: 0.85;
}
#${SCRIPT_ID}-panel .hp-bar-bg.has-shield {
    box-shadow: 0 0 4px rgba(9, 132, 227, 0.4);
}
#${SCRIPT_ID}-panel .hp-temp {
    font-family: var(--font-tech);
    font-size: 0.75rem;
    font-weight: 600;
    color: #0984e3;
}
#${SCRIPT_ID}-panel .armor-block {
    display: flex;
    flex-direction: column;
    align-items: center;
    cursor: pointer;
    position: relative;
    transition: transform 0.2s;
}
#${SCRIPT_ID}-panel .armor-block:hover {
    transform: scale(1.05);
}
#${SCRIPT_ID}-panel .armor-block:active {
    transform: scale(0.95);
}
/* AC\u63D0\u793A\u6C14\u6CE1 */
#${SCRIPT_ID}-panel .armor-block .ac-tooltip {
    position: absolute;
    bottom: 110%;
    left: 50%;
    transform: translateX(-50%) translateY(5px);
    background: rgba(45, 52, 54, 0.95);
    color: #fff;
    padding: 8px 12px;
    border-radius: 8px;
    font-size: 0.7rem;
    width: max-content;
    max-width: 180px;
    z-index: 100;
    pointer-events: none;
    opacity: 0;
    visibility: hidden;
    transition: opacity 0.2s, transform 0.2s, visibility 0.2s;
    box-shadow: 0 4px 15px rgba(0,0,0,0.2);
    text-align: center;
    line-height: 1.4;
}
#${SCRIPT_ID}-panel .armor-block .ac-tooltip::after {
    content: '';
    position: absolute;
    top: 100%;
    left: 50%;
    transform: translateX(-50%);
    border-width: 6px;
    border-style: solid;
    border-color: rgba(45, 52, 54, 0.95) transparent transparent transparent;
}
#${SCRIPT_ID}-panel .armor-block .ac-tooltip.show {
    opacity: 1;
    visibility: visible;
    transform: translateX(-50%) translateY(0);
}
#${SCRIPT_ID}-panel .shield-icon {
    width: 30px;
    height: 34px;
    background: url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 24 24' fill='none' stroke='%233B4259' stroke-width='1.5' stroke-linecap='round' stroke-linejoin='round'%3E%3Cpath d='M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z'/%3E%3C/svg%3E") no-repeat center;
    background-size: contain;
    display: flex;
    align-items: center;
    justify-content: center;
    font-family: var(--font-tech);
    font-weight: bold;
    font-size: 0.8rem;
    color: var(--primary);
    padding-top: 1px;
}
#${SCRIPT_ID}-panel .armor-label {
    font-size: 0.65rem;
    text-transform: uppercase;
    letter-spacing: 1px;
    color: #2d3436;
    margin-top: 2px;
    font-weight: 700;
    text-shadow: 0 0 2px rgba(255,255,255,0.8);
}
#${SCRIPT_ID}-panel .exp-text {
    display: flex;
    justify-content: space-between;
    font-size: 0.8rem;
    color: #2d3436; /* Darker text */
    margin-top: 4px;
    font-weight: 700;
    text-shadow: 0 0 2px rgba(255,255,255,0.8);
    font-weight: 600;
}
#${SCRIPT_ID}-panel .exp-track {
    height: 10px;
    background: #e0e0e0;
    border-radius: 4px 0 0 4px;
    overflow: hidden;
    position: relative;
    clip-path: polygon(0 0, 100% 0, 100% 20%, 95% 100%, 0 100%);
}
#${SCRIPT_ID}-panel .exp-fill {
    height: 100%;
    width: 49%;
    background: linear-gradient(90deg, #6C5CE7, #00CEC9);
    position: absolute;
    top: 0;
    left: 0;
    transition: width 0.4s cubic-bezier(0.18, 0.89, 0.32, 1.28);
}
#${SCRIPT_ID}-panel main {
    flex: 1;
    min-height: 0;
    overflow-y: auto;
    overscroll-behavior: contain;
    touch-action: pan-y;
    -webkit-overflow-scrolling: touch;
    padding: 20px;
    scrollbar-width: none;
}
#${SCRIPT_ID}-panel main::-webkit-scrollbar {
    display: none;
}
#${SCRIPT_ID}-panel .stats-dashboard {
    display: flex;
    flex-direction: column;
    gap: 15px;
    margin-bottom: 25px;
}
#${SCRIPT_ID}-panel .primary-stats {
    display: grid;
    grid-template-columns: repeat(3, 1fr);
    gap: 8px;
}
#${SCRIPT_ID}-panel .p-stat-card {
    background: #fff;
    border-radius: 10px;
    padding: 10px 8px;
    position: relative;
    overflow: hidden;
    box-shadow: var(--shadow-soft);
    display: flex;
    flex-direction: column;
    justify-content: space-between;
    border: 1px solid rgba(0, 0, 0, 0.03);
    transition: transform 0.2s;
}
#${SCRIPT_ID}-panel .p-stat-card:active {
    transform: scale(0.98);
}
#${SCRIPT_ID}-panel .p-stat-card.atk {
    background: linear-gradient(135deg, #fff 0%, #fff0f0 100%);
    border-bottom: 2px solid var(--danger);
}
#${SCRIPT_ID}-panel .p-stat-card.phy {
    background: linear-gradient(135deg, #fff 0%, #fffdf0 100%);
    border-bottom: 2px solid var(--gold);
}
#${SCRIPT_ID}-panel .p-stat-card.mag {
    background: linear-gradient(135deg, #fff 0%, #f0f3ff 100%);
    border-bottom: 2px solid var(--accent);
}
#${SCRIPT_ID}-panel .p-stat-label {
    font-size: 0.55rem;
    color: var(--text-sub);
    font-weight: 600;
    letter-spacing: 0.5px;
    display: flex;
    align-items: center;
    gap: 3px;
}
#${SCRIPT_ID}-panel .p-stat-label i {
    font-size: 0.7rem;
}
#${SCRIPT_ID}-panel .p-stat-value {
    font-family: var(--font-tech);
    font-size: 1.1rem;
    font-weight: 700;
    color: var(--text-main);
    margin: 2px 0;
    line-height: 1;
}
#${SCRIPT_ID}-panel .p-stat-sub {
    font-size: 0.55rem;
    color: #999;
    font-weight: 500;
}
#${SCRIPT_ID}-panel .crit-stats-row {
    display: grid;
    grid-template-columns: repeat(3, 1fr);
    gap: 6px;
}
#${SCRIPT_ID}-panel .cs-card {
    background: #fff;
    border-radius: 8px;
    padding: 6px 3px;
    display: flex;
    flex-direction: column;
    align-items: center;
    justify-content: center;
    box-shadow: var(--shadow-soft);
    border: 1px solid rgba(0, 0, 0, 0.03);
    position: relative;
    overflow: hidden;
}
#${SCRIPT_ID}-panel .cs-card::after {
    content: '';
    position: absolute;
    top: 0;
    left: 0;
    width: 100%;
    height: 2px;
    background: linear-gradient(90deg, transparent, var(--gold), transparent);
    opacity: 0.5;
}
#${SCRIPT_ID}-panel .cs-icon {
    font-size: 0.85rem;
    color: var(--gold);
    margin-bottom: 2px;
}
#${SCRIPT_ID}-panel .cs-value {
    font-family: var(--font-tech);
    font-size: 1rem;
    font-weight: 700;
    color: var(--text-main);
    line-height: 1;
}
#${SCRIPT_ID}-panel .cs-label {
    font-size: 0.55rem;
    color: var(--text-sub);
    margin-top: 2px;
    font-weight: 600;
    transform: scale(0.85);
}
#${SCRIPT_ID}-panel .cs-card.attack-count-card {
    overflow: visible;
    z-index: 4;
}
#${SCRIPT_ID}-panel .cs-label-line {
    display: flex;
    align-items: center;
    justify-content: center;
    gap: 1px;
    margin-top: 2px;
}
#${SCRIPT_ID}-panel .cs-label-line .cs-label {
    margin-top: 0;
}
#${SCRIPT_ID}-panel .attack-count-info-trigger {
    appearance: none;
    width: auto;
    height: auto;
    min-width: 0;
    padding: 0 1px;
    border: 0;
    background: transparent;
    color: #9f917f;
    font-family: var(--font-tech);
    font-size: 0.45rem;
    font-weight: 800;
    line-height: 1;
    opacity: 0.72;
    cursor: pointer;
    transform: translateY(-1px);
    transition: color 0.16s, opacity 0.16s;
}
#${SCRIPT_ID}-panel .attack-count-info-trigger:hover,
#${SCRIPT_ID}-panel .attack-count-info-trigger[aria-expanded="true"] {
    color: #6f6252;
    background: transparent;
    opacity: 1;
    transform: translateY(-1px);
}
#${SCRIPT_ID}-panel .attack-count-tooltip {
    position: absolute;
    top: calc(100% + 8px);
    left: 0;
    width: 190px;
    box-sizing: border-box;
    padding: 8px 10px;
    border: 1px solid rgba(193, 154, 107, 0.28);
    border-radius: 8px;
    background: rgba(45, 52, 54, 0.97);
    color: #f8f5ef;
    box-shadow: 0 6px 18px rgba(0, 0, 0, 0.22);
    font-size: 0.66rem;
    font-weight: 500;
    line-height: 1.45;
    text-align: left;
    pointer-events: none;
    opacity: 0;
    visibility: hidden;
    transform: translateY(-4px);
    transition: opacity 0.18s, visibility 0.18s, transform 0.18s;
    z-index: 30;
}
#${SCRIPT_ID}-panel .attack-count-tooltip::before {
    content: '';
    position: absolute;
    bottom: 100%;
    left: 46px;
    border-width: 0 6px 6px;
    border-style: solid;
    border-color: transparent transparent rgba(45, 52, 54, 0.97);
}
#${SCRIPT_ID}-panel .attack-count-tooltip strong {
    color: #e5bd82;
    font-weight: 700;
}
#${SCRIPT_ID}-panel .attack-count-tooltip.show {
    opacity: 1;
    visibility: visible;
    transform: translateY(0);
}
#${SCRIPT_ID}-panel .cs-combined-value {
    display: inline-flex;
    align-items: baseline;
    justify-content: center;
    gap: 4px;
    min-width: 64px;
    white-space: nowrap;
}
#${SCRIPT_ID}-panel .cs-threshold-main,
#${SCRIPT_ID}-panel .cs-rate-value {
    display: inline-block;
    font-size: 1rem;
    font-weight: 700;
    line-height: 1;
}
#${SCRIPT_ID}-panel .cs-value-separator {
    color: #b8aa98;
    font-size: 0.78rem;
    font-weight: 500;
}
#${SCRIPT_ID}-panel .cs-rate-value {
    color: var(--text-main);
}
#${SCRIPT_ID}-panel .cs-combined-label {
    white-space: nowrap;
    transform: scale(0.85);
}



    /* ========== Buff Bar (Icon Array) ========== */
    #${SCRIPT_ID}-panel .buff-bar-container {
        display: flex;
        flex-wrap: wrap;
        gap: 8px;
        margin-top: 8px; /* Tighter spacing */
        padding-top: 8px; /* Reduced padding */
        padding-left: 5px;
        min-height: 0; /* Remove min-height to avoid gap when empty */
    }

    #${SCRIPT_ID}-panel .buff-icon-item {
        width: 36px;
        height: 36px;
        border-radius: 8px;
        display: flex;
        align-items: center;
        justify-content: center;
        position: relative;
        cursor: pointer;
        background: #f8f9fa;
        border: 1px solid #e0e0e0;
        transition: all 0.2s cubic-bezier(0.25, 0.8, 0.25, 1);
        user-select: none;
    }

    #${SCRIPT_ID}-panel .buff-icon-item:active {
        transform: scale(0.92);
    }

    /* 增益样式 - 金色/绿色 */
    #${SCRIPT_ID}-panel .buff-icon-item.is-buff {
        background: linear-gradient(135deg, #fffbeb 0%, #fff 100%);
        border: 1px solid #f1c40f;
        color: #f39c12;
        box-shadow: 0 2px 5px rgba(241, 196, 15, 0.15);
    }

    /* 减益样式 - 红色/紫色 */
    #${SCRIPT_ID}-panel .buff-icon-item.is-debuff {
        background: linear-gradient(135deg, #fff5f5 0%, #fff 100%);
        border: 1px solid #e94560;
        color: #c0392b;
        box-shadow: 0 2px 5px rgba(233, 69, 96, 0.15);
    }

    #${SCRIPT_ID}-panel .buff-icon-item i {
        font-size: 1.4rem;
    }

    /* 剩余回合角标 */
    #${SCRIPT_ID}-panel .buff-duration-badge {
        position: absolute;
        bottom: -4px;
        right: -4px;
        background: #2D3436;
        color: #fff;
        font-size: 0.55rem;
        padding: 1px 4px;
        border-radius: 4px;
        font-family: var(--font-tech);
        font-weight: 700;
        line-height: 1;
        box-shadow: 0 1px 3px rgba(0,0,0,0.2);
        z-index: 2;
    }
    #${SCRIPT_ID}-panel .buff-icon-item.is-debuff .buff-duration-badge {
        background: #c0392b;
    }

    /* Tooltip 样式 */
    #${SCRIPT_ID}-panel .buff-tooltip {
        position: absolute;
        bottom: 115%;
        left: 0;
        transform: translateY(5px);
        background: rgba(45, 52, 54, 0.98);
        color: #fff;
        padding: 8px 10px;
        border-radius: 6px;
        font-size: 0.75rem;
        width: max-content;
        max-width: 150px;
        z-index: 100;
        pointer-events: none;
        opacity: 0;
        transition: opacity 0.2s, transform 0.2s;
        box-shadow: 0 4px 15px rgba(0,0,0,0.2);
        text-align: left;
        visibility: hidden;
        white-space: normal;
        word-break: break-all;
    }

    #${SCRIPT_ID}-panel .buff-icon-item:hover .buff-tooltip,
    #${SCRIPT_ID}-panel .buff-icon-item:active .buff-tooltip {
        opacity: 1;
        visibility: visible;
        transform: translateY(0);
    }

    /* Tooltip 小三角 */
    #${SCRIPT_ID}-panel .buff-tooltip::after {
        content: '';
        position: absolute;
        top: 100%;
        left: 15px;
        border-width: 5px;
        border-style: solid;
        border-color: rgba(45, 52, 54, 0.98) transparent transparent transparent;
    }

    #${SCRIPT_ID}-panel .buff-tooltip-name {
        font-weight: 700;
        color: #ffeaa7;
        margin-bottom: 3px;
        font-size: 0.8rem;
        border-bottom: 1px solid rgba(255,255,255,0.2);
        padding-bottom: 2px;
        display: block;
    }
    #${SCRIPT_ID}-panel .buff-tooltip-desc {
        color: #dfe6e9;
        line-height: 1.3;
        display: block;
    }
#${SCRIPT_ID}-panel .compact-attr-grid {
    display: grid;
    grid-template-columns: repeat(6, 1fr);
    gap: 5px;
}
#${SCRIPT_ID}-panel .c-attr-card {
    background: #fff;
    border-radius: 8px;
    padding: 8px 2px;
    text-align: center;
    border: 1px solid #eee;
    cursor: pointer;
    transition: all 0.2s;
    box-shadow: 0 2px 5px rgba(0, 0, 0, 0.02);
}
#${SCRIPT_ID}-panel .c-attr-card:active {
    transform: scale(0.95);
    border-color: var(--accent);
    background: var(--bg-color);
}
#${SCRIPT_ID}-panel .c-attr-name {
    font-size: 0.55rem;
    color: #666;
    font-weight: 700;
    margin-bottom: 2px;
}
#${SCRIPT_ID}-panel .c-attr-mod {
    font-size: 0.9rem;
    font-weight: 700;
    color: var(--primary);
}
#${SCRIPT_ID}-panel .c-attr-score {
    font-size: 0.5rem;
    color: #888;
    margin-top: 2px;
    background: rgba(0, 0, 0, 0.06);
    border-radius: 3px;
    display: inline-block;
    padding: 0 4px;
}
#${SCRIPT_ID}-panel .attr-points-row {
    display: flex;
    align-items: center;
    justify-content: center;
    gap: 8px;
    margin-top: 10px;
    padding: 8px 12px;
    background: linear-gradient(135deg, #fff 0%, #f0f3ff 100%);
    border-radius: 8px;
    border: 1px solid rgba(108, 92, 231, 0.2);
}
#${SCRIPT_ID}-panel .attr-points-label {
    font-size: 0.7rem;
    color: var(--text-sub);
    font-weight: 600;
}
#${SCRIPT_ID}-panel .attr-points-value {
    font-size: 1rem;
    font-weight: 700;
    color: var(--accent);
    background: rgba(108, 92, 231, 0.1);
    padding: 2px 10px;
    border-radius: 10px;
}
#${SCRIPT_ID}-panel .attr-points-value.rp-value {
    color: #e17055;
    background: rgba(225, 112, 85, 0.1);
}
#${SCRIPT_ID}-panel .rp-divider {
    width: 1px;
    height: 16px;
    background: rgba(0,0,0,0.12);
    margin: 0 4px;
}
#${SCRIPT_ID}-panel .c-attr-card {
    position: relative;
}
#${SCRIPT_ID}-panel .attr-points-add {
    font-size: 1.1rem;
    color: var(--accent);
    cursor: pointer;
    display: flex;
    align-items: center;
    transition: transform 0.15s;
}
#${SCRIPT_ID}-panel .attr-points-add:active {
    transform: scale(0.85);
}
#${SCRIPT_ID}-panel .compact-attr-grid.allocating .c-attr-card {
    cursor: pointer;
    border: 1.5px solid var(--accent);
    animation: attr-pulse 1.2s ease-in-out infinite;
}
#${SCRIPT_ID}-panel .compact-attr-grid.allocating .c-attr-card[data-base="30"] {
    cursor: not-allowed;
    border-color: #ddd;
    opacity: 0.5;
    animation: none;
}
@keyframes attr-pulse {
    0%, 100% { box-shadow: 0 0 0 0 rgba(108, 92, 231, 0.15); }
    50% { box-shadow: 0 0 0 4px rgba(108, 92, 231, 0.1); }
}

/* ===== 特质区域（仪表盘摘要） ===== */
#${SCRIPT_ID}-panel .traits-summary {
    margin-top: 4px;
}
#${SCRIPT_ID}-panel .trait-chips-row {
    display: flex;
    flex-wrap: wrap;
    gap: 6px;
}
#${SCRIPT_ID}-panel .trait-chip {
    font-size: 0.7rem;
    font-weight: 600;
    padding: 3px 10px;
    border-radius: 20px;
    background: rgba(45,106,79,0.08);
    color: #2d6a4f;
    border: 1px solid rgba(45,106,79,0.15);
}
#${SCRIPT_ID}-panel .trait-chip.tag-negative {
    background: rgba(192,57,43,0.08);
    color: #c0392b;
    border-color: rgba(192,57,43,0.15);
}
#${SCRIPT_ID}-panel .trait-chip.tag-neutral {
    background: rgba(212,168,83,0.1);
    color: #b8860b;
    border-color: rgba(212,168,83,0.2);
}
#${SCRIPT_ID}-panel .trait-chip.tag-lifeskill {
    background: rgba(9,132,227,0.08);
    color: #0984e3;
    border-color: rgba(9,132,227,0.15);
}
#${SCRIPT_ID}-panel .trait-chip.tag-extra {
    background: rgba(99,110,114,0.08);
    color: #636e72;
    border-color: rgba(99,110,114,0.15);
}
#${SCRIPT_ID}-panel .traits-empty {
    text-align: center;
    color: var(--text-sub);
    font-size: 0.75rem;
    padding: 16px;
    background: #fff;
    border-radius: 10px;
    border: 1px dashed #ddd;
}

/* ===== 特质独立页面 ===== */
#${SCRIPT_ID}-panel .traits-page {
    padding: 0;
}
#${SCRIPT_ID}-panel .traits-page-header {
    display: flex;
    justify-content: space-between;
    align-items: center;
    gap: 8px;
    flex-wrap: wrap;
    margin-bottom: 12px;
}
#${SCRIPT_ID}-panel .traits-page-title {
    font-size: 1rem;
    font-weight: 700;
    color: var(--primary);
    display: flex;
    align-items: center;
    gap: 6px;
    white-space: nowrap;
    flex-shrink: 0;
}
#${SCRIPT_ID}-panel .traits-page-title i {
    color: var(--accent);
}
#${SCRIPT_ID}-panel .traits-page-actions {
    display: flex;
    align-items: center;
    gap: 8px;
    flex-wrap: wrap;
    justify-content: flex-end;
}
#${SCRIPT_ID}-panel .traits-rp-badge {
    font-size: 0.75rem;
    font-weight: 700;
    color: var(--accent);
    display: flex;
    align-items: center;
    gap: 3px;
}
#${SCRIPT_ID}-panel .traits-shop-btn {
    font-size: 0.72rem;
    font-weight: 700;
    color: #fff;
    background: var(--accent);
    border: none;
    border-radius: 16px;
    padding: 5px 12px;
    cursor: pointer;
    display: flex;
    align-items: center;
    gap: 4px;
    white-space: nowrap;
    transition: all 0.2s;
}
#${SCRIPT_ID}-panel .traits-shop-btn:hover {
    background: #1b4332;
}
#${SCRIPT_ID}-panel .traits-shop-btn.equip-shop-btn {
    background: #3b82f6;
}
#${SCRIPT_ID}-panel .traits-shop-btn.equip-shop-btn:hover {
    background: #1d4ed8;
}
#${SCRIPT_ID}-panel .traits-page-header {
    flex-wrap: wrap;
    gap: 10px;
}
#${SCRIPT_ID}-panel .traits-page-actions {
    padding: 5px 6px;
    border-radius: 14px;
    background: linear-gradient(135deg, rgba(255,255,255,.96), rgba(248,246,239,.92));
    border: 1px solid rgba(93, 76, 48, .12);
    box-shadow: 0 4px 14px rgba(73, 55, 30, .10), inset 0 1px 0 rgba(255,255,255,.86);
}
#${SCRIPT_ID}-panel .traits-rp-badge {
    min-height: 31px;
    padding: 0 9px;
    border-right: 1px solid rgba(93, 76, 48, .14);
    margin-right: 1px;
    color: #9a6818;
    white-space: nowrap;
}
#${SCRIPT_ID}-panel .traits-shop-btn {
    min-height: 31px;
    padding: 7px 13px;
    border-radius: 10px;
    letter-spacing: .01em;
    box-shadow: 0 3px 8px rgba(28, 45, 38, .16), inset 0 1px 0 rgba(255,255,255,.22);
    transform: translateY(0);
}
#${SCRIPT_ID}-panel .traits-shop-btn:hover {
    transform: translateY(-1px);
    box-shadow: 0 5px 12px rgba(28, 45, 38, .22), inset 0 1px 0 rgba(255,255,255,.25);
}
#${SCRIPT_ID}-panel .traits-shop-btn:active {
    transform: translateY(1px);
}
#${SCRIPT_ID}-panel .traits-shop-btn:focus-visible {
    outline: 2px solid rgba(212, 168, 83, .8);
    outline-offset: 2px;
}
#${SCRIPT_ID}-panel #traits-page-shop-btn {
    background: linear-gradient(135deg, #3d8d67, #256044);
}
#${SCRIPT_ID}-panel #traits-page-shop-btn:hover {
    background: linear-gradient(135deg, #347b59, #1d4d36);
}
#${SCRIPT_ID}-panel #traits-page-equip-shop-btn {
    background: linear-gradient(135deg, #4f8eea, #2861b5);
}
#${SCRIPT_ID}-panel #traits-page-equip-shop-btn:hover {
    background: linear-gradient(135deg, #407ed8, #21539a);
}
#${SCRIPT_ID}-panel #traits-page-wild-btn {
    color: #342213;
    background: linear-gradient(135deg, #f7c86b, #d58c2d);
    border: 1px solid rgba(126, 75, 16, .28);
    box-shadow: 0 3px 10px rgba(171, 102, 20, .26), inset 0 1px 0 rgba(255, 235, 170, .56);
}
#${SCRIPT_ID}-panel #traits-page-wild-btn:hover {
    background: linear-gradient(135deg, #ffd888, #bd7221);
    box-shadow: 0 5px 14px rgba(171, 102, 20, .34), inset 0 1px 0 rgba(255, 242, 193, .64);
}
@media (max-width: 470px) {
    #${SCRIPT_ID}-panel .traits-page-header {
        align-items: stretch;
    }
    #${SCRIPT_ID}-panel .traits-page-title {
        width: 100%;
    }
    #${SCRIPT_ID}-panel .traits-page-actions {
        width: 100%;
        justify-content: stretch;
    }
    #${SCRIPT_ID}-panel .traits-shop-btn {
        flex: 1 1 auto;
        justify-content: center;
        padding-left: 8px;
        padding-right: 8px;
    }
}
#${SCRIPT_ID}-panel .traits-slot-info {
    font-size: 0.75rem;
    font-weight: 600;
    color: var(--text-sub);
    padding: 8px 12px;
    background: rgba(45,106,79,0.04);
    border-radius: 8px;
    margin-bottom: 12px;
    display: flex;
    align-items: center;
    gap: 5px;
}
#${SCRIPT_ID}-panel .traits-list {
    display: flex;
    flex-direction: column;
    gap: 6px;
}

/* 特质卡片 v2 */
#${SCRIPT_ID}-panel .trait-card-v2 {
    position: relative;
    background: rgba(255,255,255,.72);
    border-radius: 10px;
    padding: 0 12px;
    border: 1px solid rgba(45,52,54,.055);
    border-left: 2px solid var(--accent);
    box-shadow: 0 1px 3px rgba(32,39,43,.035);
    transition: background .18s ease, border-color .18s ease, box-shadow .18s ease;
}
#${SCRIPT_ID}-panel .trait-collapsed {
    width: 100%;
    text-align: left;
    cursor: pointer;
    font: inherit;
    min-height: 48px;
}
#${SCRIPT_ID}-panel .trait-collapsed .trait-card-v2-desc,
#${SCRIPT_ID}-panel .trait-collapsed .trait-card-v2-tags { display: none; }
#${SCRIPT_ID}-panel .trait-collapsed.trait-expanded .trait-card-v2-desc { display: block; margin-top: 7px; }
#${SCRIPT_ID}-panel .trait-card-v2-side { display:flex; align-items:center; gap:4px; flex-wrap:wrap; justify-content:flex-end; }
#${SCRIPT_ID}-panel .trait-expand-icon { color:var(--text-sub); transition:transform .2s; }
#${SCRIPT_ID}-panel .trait-expanded .trait-expand-icon { transform:rotate(180deg); }
#${SCRIPT_ID}-panel .trait-doom { background:linear-gradient(135deg,rgba(113,42,42,.04),#fff); }
#${SCRIPT_ID}-panel .trait-card-v2:active {
    background: #fff;
}
#${SCRIPT_ID}-panel .trait-card-v2.tag-negative {
    border-left-color: #c0392b;
}
#${SCRIPT_ID}-panel .trait-card-v2.tag-neutral {
    border-left-color: #d4a853;
}
#${SCRIPT_ID}-panel .trait-card-v2.tag-lifeskill {
    border-left-color: #0984e3;
}
#${SCRIPT_ID}-panel .trait-card-v2.tag-extra {
    border-left-color: #636e72;
}
#${SCRIPT_ID}-panel .trait-card-v2-top {
    display: flex;
    align-items: center;
    justify-content: flex-start;
    gap: 9px;
    min-height: 46px;
    margin-bottom: 0;
}
#${SCRIPT_ID}-panel .trait-card-v2-name {
    font-size: 0.88rem;
    font-weight: 700;
    color: var(--primary);
    flex: 1;
    min-width: 0;
}
#${SCRIPT_ID}-panel .trait-card-v2-tags {
    display: flex;
    gap: 4px;
    flex-wrap: wrap;
    justify-content: flex-end;
}
#${SCRIPT_ID}-panel .trait-tag {
    font-size: 0.6rem;
    font-weight: 700;
    padding: 2px 7px;
    border-radius: 10px;
    white-space: nowrap;
}
#${SCRIPT_ID}-panel .trait-tag.tag-positive {
    background: rgba(45,106,79,0.1);
    color: #2d6a4f;
}
#${SCRIPT_ID}-panel .trait-tag.tag-negative {
    background: rgba(192,57,43,0.1);
    color: #c0392b;
}
#${SCRIPT_ID}-panel .trait-tag.tag-neutral {
    background: rgba(212,168,83,0.12);
    color: #b8860b;
}
#${SCRIPT_ID}-panel .trait-tag.tag-lifeskill {
    background: rgba(9,132,227,0.1);
    color: #0984e3;
}
#${SCRIPT_ID}-panel .trait-tag.tag-extra {
    background: rgba(99,110,114,0.1);
    color: #636e72;
}
#${SCRIPT_ID}-panel .trait-card-v2-desc {
    font-size: 0.76rem;
    color: var(--text-sub);
    line-height: 1.65;
    padding: 0 0 11px;
}

#${SCRIPT_ID}-panel .trait-card-v2.trait-expanded {
    padding: 0 12px;
    background: #fff;
    border-color: rgba(45,52,54,.09);
    box-shadow: 0 3px 10px rgba(32,39,43,.07);
}
#${SCRIPT_ID}-panel .trait-card-v2.trait-expanded .trait-card-v2-top {
    min-height: 42px;
}
#${SCRIPT_ID}-panel .trait-card-v2:focus-visible {
    outline: 2px solid rgba(108,92,231,.35);
    outline-offset: 1px;
}
#${SCRIPT_ID}-panel .trait-card-v2.tag-negative { border-left-color: #c84b48; }
#${SCRIPT_ID}-panel .trait-card-v2.tag-neutral { border-left-color: #c18a35; }
#${SCRIPT_ID}-panel .trait-card-v2.tag-lifeskill { border-left-color: #3986a8; }
#${SCRIPT_ID}-panel .trait-card-v2.tag-extra { border-left-color: #76808a; }
#${SCRIPT_ID}-panel .trait-card-v2.trait-doom { background: rgba(133,47,47,.045); }

#${SCRIPT_ID}-panel .floating-menu {
    position: absolute;
    bottom: 15px;
    left: 50%;
    transform: translateX(-50%);
    width: 90%;
    background: rgba(255, 255, 255, 0.85);
    backdrop-filter: blur(20px);
    -webkit-backdrop-filter: blur(20px);
    padding: 10px 20px;
    border-radius: 50px;
    display: flex;
    justify-content: space-between;
    box-shadow: 0 10px 40px rgba(0, 0, 0, 0.1);
    border: 1px solid rgba(255, 255, 255, 0.5);
    z-index: 100;
}
#${SCRIPT_ID}-panel .menu-item {
    padding: 10px;
    color: var(--text-sub);
    font-size: 1.5rem;
    cursor: pointer;
    transition: color 0.3s, transform 0.3s;
    position: relative;
}
#${SCRIPT_ID}-panel .menu-item.active {
    color: var(--accent);
    transform: translateY(-5px);
}
#${SCRIPT_ID}-panel .menu-item.active::after {
    content: '';
    position: absolute;
    bottom: 0px;
    left: 50%;
    transform: translateX(-50%);
    width: 5px;
    height: 5px;
    background: var(--accent);
    border-radius: 50%;
}
@media (max-width: 599px), (pointer: coarse), (hover: none) {
    #${SCRIPT_ID}-panel main {
        padding: 16px 16px 112px;
        padding-bottom: calc(112px + constant(safe-area-inset-bottom));
        padding-bottom: calc(112px + env(safe-area-inset-bottom, 0px));
    }
    #${SCRIPT_ID}-panel .floating-menu {
        position: fixed;
        left: 12px;
        right: 12px;
        bottom: 16px;
        bottom: calc(16px + constant(safe-area-inset-bottom));
        bottom: calc(16px + env(safe-area-inset-bottom, 0px));
        transform: none;
        width: auto;
        max-width: 420px;
        margin: 0 auto;
        min-height: 48px;
        padding: 8px 14px;
        background: rgba(255, 255, 255, 0.98);
        box-shadow: 0 12px 32px rgba(0, 0, 0, 0.18);
        border-radius: 22px;
        z-index: 2147483643;
    }
    #${SCRIPT_ID}-panel .menu-item {
        padding: 8px 10px;
        font-size: 1.25rem;
    }
}
#${SCRIPT_ID}-panel .view-section {
    display: none;
    animation: ${SCRIPT_ID}-fadeIn 0.3s ease;
}
#${SCRIPT_ID}-panel .view-section.active {
    display: block;
}
@keyframes ${SCRIPT_ID}-fadeIn {
    from { opacity: 0; transform: translateY(5px); }
    to { opacity: 1; transform: translateY(0); }
}
#${SCRIPT_ID}-panel .section-title {
    font-size: 1.1rem;
    font-weight: 700;
    color: var(--primary);
    margin-bottom: 15px;
    display: flex;
    align-items: center;
    gap: 10px;
}
#${SCRIPT_ID}-panel .section-title::before {
    content: '';
    display: block;
    width: 4px;
    height: 16px;
    background: var(--accent);
    transform: skewX(-15deg);
}
#${SCRIPT_ID}-panel .visual-gear-container {
    position: relative;
    width: 100%;
    max-width: 380px;
    aspect-ratio: 1 / 1;
    margin: 0 auto 15px;
    background-color: var(--bg-color);
    background-image: url('https://dnf.rown.dpdns.org/background/29l6g5.webp');
    background-size: cover;
    background-position: center;
    background-repeat: no-repeat;
}
#${SCRIPT_ID}-panel .gear-absolute {
    position: absolute;
    transform: translate(-50%, -50%);
}
#${SCRIPT_ID}-panel .pos-shoulder { top: 21.2343%; left: 15.873%; }
#${SCRIPT_ID}-panel .pos-top { top: 34.9248%; left: 7.93651%; }
#${SCRIPT_ID}-panel .pos-belt { top: 50.0041%; left: 5.15873%; }
#${SCRIPT_ID}-panel .pos-bottom { top: 78.774%; left: 15.6746%; }
#${SCRIPT_ID}-panel .pos-shoes { top: 78.9724%; left: 84.5238%; }
#${SCRIPT_ID}-panel .pos-weapon { top: 65.4803%; left: 7.7381%; }
#${SCRIPT_ID}-panel .pos-neck { top: 21.4327%; left: 84.3254%; }
#${SCRIPT_ID}-panel .pos-offhand { top: 35%; left: 77%; }
#${SCRIPT_ID}-panel .pos-wrist { top: 50.2025%; left: 94.8413%; }
#${SCRIPT_ID}-panel .pos-ring { top: 65.4803%; left: 92.0635%; }
#${SCRIPT_ID}-panel .pos-special { top: 14.2%; left: 33.2%; }
#${SCRIPT_ID}-panel .equip-slot-small {
    width: 44px;
    height: 44px;
    border-radius: 50%;
    display: flex;
    align-items: center;
    justify-content: center;
    cursor: pointer;
    z-index: 5;
    background: #fff;
    box-shadow: 0 4px 10px rgba(0, 0, 0, 0.2);
    border: 2px solid #fff;
    transition: transform 0.2s;
}
#${SCRIPT_ID}-panel .equip-slot-small:active {
    transform: translate(-50%, -50%) scale(0.95);
}
#${SCRIPT_ID}-panel .type-armor {
    border-color: #f1c40f;
    box-shadow: 0 0 0 2px #fff, 0 0 10px rgba(241, 196, 15, 0.5);
}
#${SCRIPT_ID}-panel .type-armor .slot-icon {
    color: #f39c12;
}
#${SCRIPT_ID}-panel .type-weapon {
    border-color: #e74c3c;
    box-shadow: 0 0 0 2px #fff, 0 0 12px rgba(231, 76, 60, 0.6);
    transform: translate(-50%, -50%) scale(1.1);
}
#${SCRIPT_ID}-panel .type-weapon .slot-icon {
    color: #c0392b;
}
#${SCRIPT_ID}-panel .type-acc {
    border-color: #6c5ce7;
    box-shadow: 0 0 0 2px #fff, 0 0 10px rgba(108, 92, 231, 0.5);
}
#${SCRIPT_ID}-panel .type-acc .slot-icon {
    color: #574b90;
}
#${SCRIPT_ID}-panel .type-special {
    border-color: #2aa198;
    box-shadow: 0 0 0 2px #fff, 0 0 10px rgba(42, 161, 152, 0.45);
}
#${SCRIPT_ID}-panel .type-special .slot-icon {
    color: #1f8f86;
}
#${SCRIPT_ID}-panel .slot-icon {
    font-size: 1.4rem;
    display: flex;
    align-items: center;
    justify-content: center;
    width: 100%;
    height: 100%;
}
/* 内联 SVG 图标样式 */
#${SCRIPT_ID}-panel .game-icon-svg {
    width: 1.4em;
    height: 1.4em;
    fill: currentColor;
    transition: transform 0.2s ease;
    display: inline-block;
    vertical-align: middle;
}
#${SCRIPT_ID}-panel .equip-slot-small:hover .game-icon-svg {
    transform: scale(1.15);
}
#${SCRIPT_ID}-panel .inv-icon .game-icon-svg {
    width: 1.2em;
    height: 1.2em;
}
/* 技能 SVG 图标样式 */
#${SCRIPT_ID}-panel .skill-icon-svg {
    width: 1.5em;
    height: 1.5em;
    fill: currentColor;
    transition: transform 0.2s ease;
    display: inline-block;
    vertical-align: middle;
}
#${SCRIPT_ID}-panel .skill-slot .skill-icon-svg {
    width: 1.3em;
    height: 1.3em;
}
#${SCRIPT_ID}-panel .skill-node .skill-icon-svg {
    width: 1.5em;
    height: 1.5em;
}
#${SCRIPT_ID}-panel .skill-node.node-awakening .skill-icon-svg {
    width: 1.8em;
    height: 1.8em;
}
#${SCRIPT_ID}-panel .skill-node:hover .skill-icon-svg {
    transform: scale(1.1);
}
#${SCRIPT_ID}-panel .slot-label {
    position: absolute;
    top: -24px;
    left: 50%;
    transform: translateX(-50%);
    background: rgba(255, 255, 255, 0.95);
    color: #2D3436;
    font-size: 10px;
    padding: 3px 10px;
    border-radius: 12px;
    white-space: nowrap;
    pointer-events: none;
    font-family: var(--font-tech);
    letter-spacing: 0.5px;
    box-shadow: 0 2px 6px rgba(0, 0, 0, 0.15);
    border: 1px solid rgba(0, 0, 0, 0.08);
    font-weight: 600;
}
#${SCRIPT_ID}-panel .slot-label.slot-empty {
    background: rgba(230, 230, 230, 0.5);
    color: rgba(100, 100, 100, 0.9);
    box-shadow: 0 1px 3px rgba(0, 0, 0, 0.08);
    border: 1px solid rgba(180, 180, 180, 0.4);
    font-weight: 500;
}
#${SCRIPT_ID}-panel .slot-label .myth-gradient-text {
    background: linear-gradient(90deg, #e8198b, #f1c40f, #e8198b);
    background-size: 200% auto;
    -webkit-background-clip: text;
    -webkit-text-fill-color: transparent;
    background-clip: text;
    font-weight: 700;
    animation: ${SCRIPT_ID}-mythShine 2s linear infinite;
}
@keyframes ${SCRIPT_ID}-mythShine {
    0% { background-position: 0% center; }
    100% { background-position: 200% center; }
}
#${SCRIPT_ID}-panel .pos-bottom .slot-label { left: 50%; transform: translateX(-50%); top: auto; bottom: -24px; }
#${SCRIPT_ID}-panel .pos-shoes .slot-label { left: 50%; transform: translateX(-50%); top: auto; bottom: -24px; }
#${SCRIPT_ID}-panel .inv-container {
    background: #fff;
    border-radius: 16px;
    padding: 15px;
    box-shadow: var(--shadow-soft);
}
#${SCRIPT_ID}-panel .inv-header {
    display: flex;
    justify-content: space-between;
    align-items: center;
    flex-wrap: wrap;
    gap: 8px;
    margin-bottom: 15px;
    border-bottom: 1px solid #f0f0f0;
    padding-bottom: 10px;
}
#${SCRIPT_ID}-panel .inv-filter {
    display: flex;
    gap: 15px;
    overflow-x: auto;
}
#${SCRIPT_ID}-panel .inv-gold-display {
    display: flex;
    align-items: center;
    gap: 4px;
    font-size: 0.85rem;
    font-weight: 600;
    color: #C9A227;
    background: rgba(201, 162, 39, 0.1);
    padding: 4px 10px;
    border-radius: 12px;
}
#${SCRIPT_ID}-panel .inv-gold-display i {
    font-size: 1rem;
}
#${SCRIPT_ID}-panel .gold-amount {
    display: inline-flex;
    align-items: baseline;
    gap: 2px;
    line-height: 1;
    white-space: nowrap;
}
#${SCRIPT_ID}-panel .gold-number {
    font-family: 'Rajdhani', 'Segoe UI', sans-serif;
    font-size: 1.08em;
    font-weight: 700;
    line-height: 1;
}
#${SCRIPT_ID}-panel .gold-unit {
    font-size: 0.82em;
    font-weight: 700;
    line-height: 1;
    letter-spacing: 0.02em;
}
#${SCRIPT_ID}-panel .filter-item {
    font-size: 0.8rem;
    color: var(--text-sub);
    font-weight: 600;
    cursor: pointer;
    white-space: nowrap;
}
#${SCRIPT_ID}-panel .filter-item.active {
    color: var(--accent);
    position: relative;
}
#${SCRIPT_ID}-panel .inv-grid {
    display: grid;
    grid-template-columns: repeat(4, 1fr);
    gap: 8px;
}
#${SCRIPT_ID}-panel .inv-item {
    aspect-ratio: 1;
    background: #f8f9fa;
    border-radius: 8px;
    border: 1px solid #eee;
    display: flex;
    align-items: center;
    justify-content: center;
    position: relative;
    cursor: pointer;
    transition: all 0.2s;
    min-width: 0;
    overflow: hidden;
}
#${SCRIPT_ID}-panel .inv-item:hover {
    border-color: var(--accent-light);
    background: #fff;
}
#${SCRIPT_ID}-panel .inv-icon {
    font-size: 1.2rem;
}
#${SCRIPT_ID}-panel .inv-count {
    position: absolute;
    bottom: 2px;
    right: 4px;
    font-size: 0.6rem;
    font-weight: bold;
    color: var(--text-main);
    background: rgba(255, 255, 255, 0.8);
    padding: 0 2px;
    border-radius: 2px;
}

/* ========== 道具卡片样式 ========== */
#${SCRIPT_ID}-panel .inv-item.inv-item-card {
    flex-direction: column;
    padding: 6px 4px;
    gap: 3px;
    border-width: 1.5px;
}
#${SCRIPT_ID}-panel .inv-item.inv-item-card .inv-item-name {
    font-size: 0.65rem;
    font-weight: 600;
    text-align: center;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
    width: 100%;
    padding: 0 3px;
}

/* ========== 装备箱物品样式 ========== */
#${SCRIPT_ID}-panel .inv-item.equip-box-item,
#${SCRIPT_ID}-panel .inv-item.warehouse-equipped-item {
    flex-direction: column;
    padding: 6px 4px;
    gap: 3px;
    border-width: 1.5px;
}
#${SCRIPT_ID}-panel .inv-item.equip-box-item:hover,
#${SCRIPT_ID}-panel .inv-item.warehouse-equipped-item:hover {
    filter: brightness(0.97);
    transform: scale(1.03);
}
#${SCRIPT_ID}-panel .inv-item.equip-box-item .inv-icon,
#${SCRIPT_ID}-panel .inv-item.warehouse-equipped-item .inv-icon {
    font-size: 1.3rem;
}
#${SCRIPT_ID}-panel .inv-item.equip-box-item .inv-enhance,
#${SCRIPT_ID}-panel .inv-item.warehouse-equipped-item .inv-enhance {
    position: absolute;
    top: 3px;
    right: 5px;
    font-size: 0.65rem;
    font-weight: bold;
    color: #27ae60;
}
#${SCRIPT_ID}-panel .inv-item.equip-box-item .inv-equip-name,
#${SCRIPT_ID}-panel .inv-item.warehouse-equipped-item .inv-equip-name {
    font-size: 0.65rem;
    font-weight: 600;
    text-align: center;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
    width: 100%;
    padding: 0 3px;
}
#${SCRIPT_ID}-panel .inv-item.warehouse-equipped-item .inv-warehouse-state {
    font-size: 0.55rem;
    font-weight: 700;
    color: #3b82f6;
}
#${SCRIPT_ID}-panel .inv-empty-hint {
    grid-column: 1 / -1;
    text-align: center;
    color: var(--text-sub);
    font-size: 0.75rem;
    padding: 20px;
}

/* ========== 批量销毁模式 ========== */
#${SCRIPT_ID}-panel .inv-header-right {
    display: flex;
    align-items: center;
    gap: 8px;
    flex-wrap: wrap;
    justify-content: flex-end;
}
#${SCRIPT_ID}-panel .inv-batch-btn {
    width: 28px;
    height: 28px;
    border: 1px solid #e0e0e0;
    border-radius: 6px;
    background: #fff;
    color: var(--text-sub);
    font-size: 0.85rem;
    cursor: pointer;
    display: flex;
    align-items: center;
    justify-content: center;
    transition: all 0.2s;
}
#${SCRIPT_ID}-panel .inv-batch-btn:hover {
    border-color: #e94560;
    color: #e94560;
    background: rgba(233, 69, 96, 0.05);
}
#${SCRIPT_ID}-panel .inv-batch-btn.active {
    border-color: #e94560;
    color: #fff;
    background: #e94560;
}
#${SCRIPT_ID}-panel .inv-warehouse-btn {
    width: 28px;
    padding: 0;
}
#${SCRIPT_ID}-panel .inv-warehouse-btn:hover {
    border-color: #3b82f6;
    color: #3b82f6;
    background: rgba(59, 130, 246, 0.05);
}
#${SCRIPT_ID}-panel .inv-warehouse-btn.active {
    border-color: #3b82f6;
    color: #fff;
    background: #3b82f6;
}
#${SCRIPT_ID}-panel .inv-item.batch-selectable .batch-check {
    position: absolute;
    top: 4px;
    left: 4px;
    width: 14px;
    height: 14px;
    accent-color: #e94560;
    cursor: pointer;
    z-index: 2;
}
#${SCRIPT_ID}-panel .inv-item.batch-selectable {
    cursor: pointer;
}
#${SCRIPT_ID}-panel .inv-batch-bar {
    display: flex;
    align-items: center;
    justify-content: space-between;
    padding: 8px 4px;
    margin-top: 8px;
    border-top: 1px solid #f0f0f0;
}
#${SCRIPT_ID}-panel .batch-select-all {
    font-size: 0.75rem;
    color: var(--text-sub);
    display: flex;
    align-items: center;
    gap: 4px;
    cursor: pointer;
}
#${SCRIPT_ID}-panel .batch-select-all input {
    accent-color: #e94560;
}
#${SCRIPT_ID}-panel .inv-batch-actions {
    display: flex;
    align-items: center;
    gap: 8px;
}
#${SCRIPT_ID}-panel .batch-destroy-confirm {
    padding: 5px 12px;
    border: none;
    border-radius: 6px;
    background: #e94560;
    color: #fff;
    font-size: 0.72rem;
    font-weight: 600;
    cursor: pointer;
    display: flex;
    align-items: center;
    gap: 4px;
    white-space: nowrap;
    transition: all 0.2s;
}
#${SCRIPT_ID}-panel .batch-destroy-confirm:hover {
    background: #d63851;
}
#${SCRIPT_ID}-panel .batch-warehouse-confirm {
    padding: 5px 12px;
    border: none;
    border-radius: 6px;
    background: #3b82f6;
    color: #fff;
    font-size: 0.72rem;
    font-weight: 600;
    cursor: pointer;
    display: flex;
    align-items: center;
    gap: 4px;
    white-space: nowrap;
    transition: all 0.2s;
}
#${SCRIPT_ID}-panel .batch-warehouse-confirm:hover {
    background: #2563eb;
}
#${SCRIPT_ID}-panel .batch-warehouse-hint {
    width: 24px;
    height: 24px;
    border: 1px solid #f6d877;
    border-radius: 50%;
    background: #fff3cd;
    color: #c28a00;
    cursor: pointer;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    font-size: 0.95rem;
    transition: all 0.2s;
}
#${SCRIPT_ID}-panel .batch-warehouse-hint:hover {
    background: #ffe69c;
    border-color: #e8c54b;
    color: #9a6c00;
}

/* ========== 任务删除按钮 ========== */
#${SCRIPT_ID}-panel .quest-header-right {
    display: flex;
    align-items: center;
    gap: 6px;
    margin-left: auto;
}
#${SCRIPT_ID}-panel .quest-delete-btn {
    width: 22px;
    height: 22px;
    border: none;
    border-radius: 50%;
    background: transparent;
    color: var(--text-sub);
    font-size: 0.8rem;
    cursor: pointer;
    display: flex;
    align-items: center;
    justify-content: center;
    transition: all 0.2s;
    opacity: 0;
    flex-shrink: 0;
}
#${SCRIPT_ID}-panel .quest-card:hover .quest-delete-btn {
    opacity: 1;
}
#${SCRIPT_ID}-panel .quest-delete-btn:hover {
    background: rgba(233, 69, 96, 0.1);
    color: #e94560;
}

/* ========== 弹窗操作按钮样式 ========== */
#${SCRIPT_ID}-panel .f-actions {
    padding: 12px 16px;
    padding-bottom: calc(12px + constant(safe-area-inset-bottom));
    padding-bottom: calc(12px + env(safe-area-inset-bottom, 0px));
    border-top: 1px solid #eee;
    display: flex;
    gap: 8px;
    justify-content: center;
    flex-shrink: 0;
    background: #fff;
}
#${SCRIPT_ID}-panel .f-actions.f-actions-dual {
    gap: 12px;
}
#${SCRIPT_ID}-panel .f-actions.f-actions-dual .f-action-btn {
    max-width: 100px;
}
#${SCRIPT_ID}-panel .f-actions:not(.f-actions-dual) .f-action-btn {
    flex: 0 1 auto;
    width: auto;
    max-width: 100%;
    white-space: nowrap;
}
#${SCRIPT_ID}-panel .f-action-btn {
    flex: 1;
    max-width: 120px;
    padding: 8px 16px;
    border: none;
    border-radius: 8px;
    font-size: 0.8rem;
    font-weight: 600;
    cursor: pointer;
    display: flex;
    align-items: center;
    justify-content: center;
    gap: 6px;
    transition: all 0.2s;
}
#${SCRIPT_ID}-panel .f-action-btn.equip-btn {
    background: linear-gradient(135deg, #667eea 0%, #764ba2 100%);
    color: #fff;
}
#${SCRIPT_ID}-panel .f-action-btn.equip-offhand-btn {
    background: linear-gradient(135deg, #c0392b 0%, #e74c3c 100%);
    color: #fff;
}
#${SCRIPT_ID}-panel .f-action-btn.equip-btn:hover {
    transform: translateY(-2px);
    box-shadow: 0 4px 12px rgba(102, 126, 234, 0.4);
}
#${SCRIPT_ID}-panel .f-action-btn.unequip-btn {
    background: #f0f0f0;
    color: #666;
}
#${SCRIPT_ID}-panel .f-action-btn.unequip-btn:hover {
    background: #e94560;
    color: #fff;
    transform: translateY(-2px);
}

/* ========== Fusion Card 弹窗样式 (popup_final风格) ========== */
#${SCRIPT_ID}-popup.fusion-popup-overlay {
    /* 直接锚定可视视口，规避部分浏览器 position:absolute 嵌套 fixed 父级时把 100% 解析成布局视口的问题 */
    position: fixed;
    top: 0;
    left: 0;
    right: 0;
    bottom: 0;
    /* 显式高度兜底，老内核取 100vh，新内核走 100dvh */
    height: 100vh;
    height: 100dvh;
    background: rgba(0, 0, 0, 0.5);
    display: flex;
    align-items: center;
    justify-content: center;
    z-index: 1000;
    overflow-x: hidden;
    overflow-y: auto;
    -webkit-overflow-scrolling: touch;
    padding: 16px 12px;
    padding-bottom: calc(16px + constant(safe-area-inset-bottom));
    padding-bottom: calc(16px + env(safe-area-inset-bottom, 0px));
    animation: ${SCRIPT_ID}-popupFadeIn 0.2s ease;
}
@keyframes ${SCRIPT_ID}-popupFadeIn {
    from { opacity: 0; }
    to { opacity: 1; }
}

/* Fusion Card 主体 */
#${SCRIPT_ID}-panel .fusion-card {
    width: min(300px, 100%);
    /* 多级回退：老内核走 100% / 100vh，新内核走 100dvh，避免地址栏导致的可视视口与布局视口错位 */
    max-height: calc(100% - 32px - env(safe-area-inset-bottom, 0px));
    max-height: calc(100vh - 32px - env(safe-area-inset-bottom, 0px));
    max-height: calc(100dvh - 32px - env(safe-area-inset-bottom, 0px));
    background: #fff;
    border-radius: 12px;
    box-shadow: 0 15px 40px rgba(59, 66, 89, 0.15);
    overflow: hidden;
    border: 1px solid rgba(0, 0, 0, 0.03);
    position: relative;
    animation: ${SCRIPT_ID}-slideUp 0.5s ease;
    flex-shrink: 0;
    display: flex;
    flex-direction: column;
    min-height: 0;
}
@keyframes ${SCRIPT_ID}-slideUp {
    from { opacity: 0; transform: translateY(20px); }
    to { opacity: 1; transform: translateY(0); }
}

/* 关闭按钮 */
#${SCRIPT_ID}-panel .fusion-card .popup-close {
    position: absolute;
    top: 10px;
    right: 10px;
    width: 24px;
    height: 24px;
    border: none;
    background: rgba(0, 0, 0, 0.05);
    border-radius: 50%;
    cursor: pointer;
    display: flex;
    align-items: center;
    justify-content: center;
    color: #636E72;
    transition: all 0.2s;
    z-index: 10;
}
#${SCRIPT_ID}-panel .fusion-card .popup-close:hover {
    background: rgba(0, 0, 0, 0.1);
    color: #e94560;
    transform: rotate(90deg);
}
#${SCRIPT_ID}-panel .fusion-card .popup-close i {
    font-size: 1rem;
}

/* Header 区域 */
#${SCRIPT_ID}-panel .fusion-card .f-header {
    padding: 16px 20px 8px;
    position: relative;
    background: linear-gradient(to bottom, #fff, #fafafa);
    flex-shrink: 0;
}
#${SCRIPT_ID}-panel .fusion-card .f-meta-row {
    display: flex;
    align-items: center;
    gap: 8px;
    margin-bottom: 4px;
    font-family: 'Rajdhani', sans-serif;
    font-weight: 700;
    font-size: 0.7rem;
    text-transform: uppercase;
    letter-spacing: 0.5px;
}
#${SCRIPT_ID}-panel .fusion-card .f-quality {
    background: var(--quality-color);
    -webkit-background-clip: text;
    background-clip: text;
    -webkit-text-fill-color: transparent;
    font-weight: 800;
}
#${SCRIPT_ID}-panel .fusion-card .f-type {
    color: #636E72;
    opacity: 0.8;
}

/* 名称和强化等级 */
#${SCRIPT_ID}-panel .fusion-card .f-title-row {
    display: flex;
    align-items: baseline;
    gap: 6px;
    margin-top: 2px;
    line-height: 1.1;
}
#${SCRIPT_ID}-panel .fusion-card .f-enhance {
    font-family: 'Rajdhani', sans-serif;
    font-size: 1.25rem;
    font-weight: 700;
    color: #6C5CE7;
}
#${SCRIPT_ID}-panel .fusion-card .f-enhance[data-val="0"] {
    color: #636E72;
    opacity: 0.5;
}
#${SCRIPT_ID}-panel .fusion-card .f-enhance[data-val^="+1"] {
    color: #6C5CE7;
}
#${SCRIPT_ID}-panel .fusion-card .f-name {
    font-family: 'Songti SC', 'SimSun', 'Libre Baskerville', serif;
    font-size: 1.25rem;
    font-weight: 700;
    background: var(--quality-color);
    -webkit-background-clip: text;
    background-clip: text;
    -webkit-text-fill-color: transparent;
}

/* 属性条 */
#${SCRIPT_ID}-panel .fusion-card .f-stat-bar {
    background: rgba(244, 245, 247, 0.6);
    border-top: 1px solid #eee;
    border-bottom: 1px solid #eee;
    padding: 8px 20px;
    display: flex;
    gap: 30px;
    margin-top: 10px;
    flex-shrink: 0;
}
#${SCRIPT_ID}-panel .fusion-card .f-mini-stat {
    display: flex;
    flex-direction: column;
}
#${SCRIPT_ID}-panel .fusion-card .f-ms-label {
    font-size: 0.65rem;
    font-weight: 700;
    color: #999;
    letter-spacing: 0.5px;
    margin-bottom: 0px;
}
#${SCRIPT_ID}-panel .fusion-card .f-ms-val {
    font-size: 1rem;
    font-weight: 700;
    color: #3B4259;
    line-height: 1.2;
}
#${SCRIPT_ID}-panel .fusion-card .f-ms-val.grade-positive {
    color: #27ae60;
}
#${SCRIPT_ID}-panel .fusion-card .f-ms-val.grade-negative {
    color: #e74c3c;
}
#${SCRIPT_ID}-panel .fusion-card .f-ms-val.grade-neutral {
    color: #636E72;
}
/* 品级+10 特殊橙色 */
#${SCRIPT_ID}-panel .fusion-card .f-ms-val.grade-legendary {
    color: #f39c12;
    text-shadow: 0 0 8px rgba(243, 156, 18, 0.4);
}

/* 内容区域 */
#${SCRIPT_ID}-panel .fusion-card .f-content {
    padding: 15px 20px;
    flex: 1 1 auto;
    min-height: 0;
    overflow-y: auto;
    overscroll-behavior: contain;
    -webkit-overflow-scrolling: touch;
}
#${SCRIPT_ID}-panel .fusion-card .f-content::-webkit-scrollbar {
    width: 5px;
}
#${SCRIPT_ID}-panel .fusion-card .f-content::-webkit-scrollbar-thumb {
    background: rgba(99, 110, 114, 0.28);
    border-radius: 999px;
}
#${SCRIPT_ID}-panel .fusion-card .f-content::-webkit-scrollbar-track {
    background: transparent;
}

/* 数据组 */
#${SCRIPT_ID}-panel .fusion-card .f-data-group {
    margin-bottom: 15px;
}
#${SCRIPT_ID}-panel .fusion-card .f-data-row {
    display: flex;
    justify-content: space-between;
    align-items: center;
    padding: 4px 0;
    border-bottom: 1px dashed rgba(0, 0, 0, 0.05);
}
#${SCRIPT_ID}-panel .fusion-card .f-data-row:last-child {
    border-bottom: none;
}
#${SCRIPT_ID}-panel .fusion-card .f-data-label {
    font-size: 0.8rem;
    color: #636E72;
    display: flex;
    align-items: center;
    gap: 6px;
}
#${SCRIPT_ID}-panel .fusion-card .f-data-label i {
    font-size: 0.9rem;
}
#${SCRIPT_ID}-panel .fusion-card .f-data-val {
    font-family: 'Rajdhani', sans-serif;
    font-weight: 700;
    color: #3B4259;
    font-size: 0.95rem;
}
#${SCRIPT_ID}-panel .fusion-card .f-data-val.val-dice {
    color: #e94560;
}
#${SCRIPT_ID}-panel .fusion-card .f-data-val.val-positive {
    color: #27ae60;
}
#${SCRIPT_ID}-panel .fusion-card .f-data-val.val-negative {
    color: #e74c3c;
}

/* 效果区域 */
#${SCRIPT_ID}-panel .fusion-card .f-section-title {
    font-size: 0.7rem;
    color: #636E72;
    font-weight: 700;
    letter-spacing: 0.5px;
    margin-bottom: 6px;
    display: flex;
    align-items: center;
    gap: 6px;
}
#${SCRIPT_ID}-panel .fusion-card .f-section-title i {
    color: #6C5CE7;
    font-size: 0.8rem;
}
#${SCRIPT_ID}-panel .fusion-card .f-effect-box {
    background: linear-gradient(180deg, rgba(252, 252, 255, 0.98) 0%, rgba(247, 248, 252, 0.98) 100%);
    border: 1px solid rgba(108, 92, 231, 0.10);
    border-radius: 14px;
    padding: 14px 16px;
    margin-bottom: 16px;
    box-shadow: inset 0 1px 0 rgba(255, 255, 255, 0.96), 0 6px 18px rgba(59, 66, 89, 0.04);
    font-size: 0.84rem;
    color: #2D3436;
    line-height: 1.7;
    white-space: normal !important;
    overflow: visible !important;
    text-overflow: clip !important;
    -webkit-line-clamp: unset !important;
    line-clamp: unset !important;
}
#${SCRIPT_ID}-panel .fusion-card .f-effect-list {
    display: flex;
    flex-direction: column;
    gap: 6px;
    margin-bottom: 16px;
}
#${SCRIPT_ID}-panel .fusion-card .f-effect-entry {
    display: flex;
    flex-direction: row;
    align-items: stretch;
    border-radius: 12px;
    background: linear-gradient(135deg, rgba(252, 252, 255, 0.98) 0%, rgba(245, 246, 252, 0.95) 100%);
    border: 1px solid rgba(108, 92, 231, 0.07);
    overflow: visible;
    flex: 0 0 auto;
    min-height: max-content;
    transition: border-color 0.2s ease, box-shadow 0.2s ease;
}
#${SCRIPT_ID}-panel .fusion-card .f-effect-entry:hover {
    border-color: rgba(108, 92, 231, 0.18);
    box-shadow: 0 4px 14px rgba(108, 92, 231, 0.06);
}
#${SCRIPT_ID}-panel .fusion-card .f-effect-entry-accent {
    width: 3px;
    min-height: 100%;
    flex-shrink: 0;
    background: linear-gradient(180deg, #8B7CF6 0%, #6C5CE7 100%);
    border-radius: 3px 0 0 3px;
}
#${SCRIPT_ID}-panel .fusion-card .f-effect-entry-content {
    flex: 1;
    min-width: 0;
    padding: 10px 14px;
    display: flex;
    flex-direction: column;
    gap: 4px;
}
#${SCRIPT_ID}-panel .fusion-card .f-effect-entry-label {
    font-size: 0.72rem;
    font-weight: 700;
    color: #6C5CE7;
    letter-spacing: 0.3px;
    line-height: 1.3;
}
#${SCRIPT_ID}-panel .fusion-card .f-effect-entry-body {
    min-width: 0;
    font-size: 0.82rem;
    font-weight: 500;
    color: #3B4259;
    line-height: 1.65;
    text-wrap: pretty;
    word-break: break-word;
    display: block !important;
    white-space: normal !important;
    overflow: visible !important;
    text-overflow: clip !important;
    max-height: none !important;
    -webkit-line-clamp: unset !important;
    line-clamp: unset !important;
}
@media (max-width: 480px) {
    #${SCRIPT_ID}-popup.fusion-popup-overlay {
        align-items: flex-start;
        padding-top: 12px;
        padding-left: 10px;
        padding-right: 10px;
        padding-bottom: calc(12px + constant(safe-area-inset-bottom));
        padding-bottom: calc(12px + env(safe-area-inset-bottom, 0px));
    }
    #${SCRIPT_ID}-panel .fusion-card {
        width: 100%;
        max-height: calc(100% - 24px - env(safe-area-inset-bottom, 0px));
        max-height: calc(100vh - 24px - env(safe-area-inset-bottom, 0px));
        max-height: calc(100dvh - 24px - env(safe-area-inset-bottom, 0px));
    }
    #${SCRIPT_ID}-panel .f-actions {
        padding-left: 12px;
        padding-right: 12px;
    }
    #${SCRIPT_ID}-panel .fusion-card .f-effect-box {
        padding: 12px 14px;
        border-radius: 14px;
        font-size: 0.82rem;
    }
    #${SCRIPT_ID}-panel .fusion-card .f-effect-entry-content {
        padding: 8px 12px;
    }
    #${SCRIPT_ID}-panel .fusion-card .f-effect-entry-label {
        font-size: 0.68rem;
    }
    #${SCRIPT_ID}-panel .fusion-card .f-effect-entry-body {
        font-size: 0.8rem;
    }
}

/* 属性加成标签容器 */
#${SCRIPT_ID}-panel .fusion-card .f-bonus-box {
    display: flex;
    flex-wrap: wrap;
    gap: 6px;
    margin-bottom: 15px;
}
#${SCRIPT_ID}-panel .fusion-card .f-tag-simple-box {
    margin-bottom: 15px;
    font-size: 0.78rem;
    color: #2d3436;
    line-height: 1.5;
}

/* 标签卡片容器 */
#${SCRIPT_ID}-panel .fusion-card .f-tag-chips-box {
    display: flex;
    flex-wrap: wrap;
    gap: 6px;
    margin-bottom: 15px;
}

/* 单个标签卡片 */
#${SCRIPT_ID}-panel .fusion-card .f-tag-chip {
    display: inline-flex;
    align-items: center;
    padding: 4px 10px;
    background: rgba(108, 92, 231, 0.08);
    border: 1px solid rgba(108, 92, 231, 0.15);
    border-radius: 6px;
    font-size: 0.72rem;
    font-weight: 600;
    color: #6C5CE7;
    transition: all 0.2s ease;
}

#${SCRIPT_ID}-panel .fusion-card .f-tag-chip:hover {
    background: rgba(108, 92, 231, 0.12);
    border-color: rgba(108, 92, 231, 0.25);
    transform: translateY(-1px);
}

/* 内凹标签 */
#${SCRIPT_ID}-panel .fusion-card .f-bonus-tag {
    display: inline-flex;
    align-items: center;
    gap: 4px;
    padding: 3px 10px;
    font-size: 0.72rem;
    font-weight: 600;
    color: #4a5568;
    background: #edf0f4;
    border-radius: 6px;
    box-shadow: inset 0 1.5px 3px rgba(0, 0, 0, 0.1),
                inset 0 0 0 1px rgba(0, 0, 0, 0.04);
    letter-spacing: 0.2px;
    line-height: 1.6;
    user-select: none;
    transition: background 0.15s;
}
#${SCRIPT_ID}-panel .fusion-card .f-bonus-tag:hover {
    background: #e2e6ec;
}
#${SCRIPT_ID}-panel .fusion-card .f-bonus-tag em {
    font-style: normal;
    font-weight: 700;
    color: #27ae60;
    font-family: var(--font-tech);
}

/* 描述/风味文字 */
#${SCRIPT_ID}-panel .fusion-card .f-flavor {
    padding-top: 10px;
    border-top: 1px solid #f0f0f0;
    font-size: 0.75rem;
    color: #3a4a5a;
    font-family: 'Kaiti SC', 'KaiTi', 'Libre Baskerville', serif;
    font-style: italic;
    line-height: 1.5;
    text-align: center;
}

/* ========== 特质商店弹窗样式 (复用开局.html风格) ========== */
#${SCRIPT_ID}-panel .ts-popup {
    --ts-accent: #2d6a4f;
    --ts-accent-hover: #1b4332;
    --ts-primary: #2d3436;
    --ts-secondary: #636e72;
    --ts-danger: #c0392b;
    --ts-gold: #d4a853;
    --ts-bg: #fdfbf7;
    width: 380px;
    max-height: 85vh;
    background: var(--ts-bg);
    border-radius: 16px;
    padding: 20px 18px 12px;
    position: relative;
    overflow: hidden;
    display: flex;
    flex-direction: column;
    gap: 12px;
    box-shadow: 0 20px 60px rgba(0,0,0,0.3);
    color: var(--ts-primary);
    font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif;
}
#${SCRIPT_ID}-panel .ts-close {
    position: absolute; top: 14px; right: 14px;
    width: 28px; height: 28px; border-radius: 50%;
    border: none; background: rgba(0,0,0,0.06);
    color: var(--ts-secondary); cursor: pointer;
    display: flex; align-items: center; justify-content: center;
    transition: all 0.2s; z-index: 10; font-size: 1rem;
}
#${SCRIPT_ID}-panel .ts-close:hover { background: rgba(192,57,43,0.1); color: var(--ts-danger); }
#${SCRIPT_ID}-panel .ts-header {
    display: flex; justify-content: space-between; align-items: center;
    padding-right: 36px; flex-shrink: 0;
}
#${SCRIPT_ID}-panel .ts-title {
    font-weight: 700; font-size: 1.05rem; color: var(--ts-primary);
    display: flex; align-items: center; gap: 6px;
}
#${SCRIPT_ID}-panel .ts-title i { color: var(--ts-accent); font-size: 1.15rem; }
#${SCRIPT_ID}-panel .ts-rp {
    font-weight: 700; font-size: 0.9rem; color: var(--ts-accent);
    display: flex; align-items: center; gap: 4px;
}
#${SCRIPT_ID}-panel .ts-slot-bar {
    font-size: 0.78rem; font-weight: 600; color: var(--ts-secondary);
    padding: 8px 14px; background: rgba(45,106,79,0.06);
    border-radius: 10px; text-align: center; flex-shrink: 0;
    border: 1px solid rgba(45,106,79,0.1);
}
#${SCRIPT_ID}-panel .ts-buy-slot {
    width: 100%; padding: 10px;
    border: 2px dashed var(--ts-accent); background: rgba(45,106,79,0.04);
    color: var(--ts-accent); border-radius: 10px;
    font-weight: 700; font-size: 0.85rem; cursor: pointer;
    display: flex; align-items: center; justify-content: center; gap: 6px;
    transition: all 0.2s; flex-shrink: 0;
}
#${SCRIPT_ID}-panel .ts-buy-slot:hover:not(:disabled) { background: rgba(45,106,79,0.1); }
#${SCRIPT_ID}-panel .ts-buy-slot:disabled { opacity: 0.4; cursor: not-allowed; }
#${SCRIPT_ID}-panel .ts-tabs { display: flex; gap: 6px; flex-shrink: 0; flex-wrap: wrap; }
#${SCRIPT_ID}-panel .ts-tab {
    padding: 6px 14px; border-radius: 20px; border: 1px solid #ddd;
    background: white; font-size: 0.8rem; font-weight: 600;
    cursor: pointer; transition: all 0.2s; color: var(--ts-secondary);
}
#${SCRIPT_ID}-panel .ts-tab:hover:not(.active) { border-color: var(--ts-accent); color: var(--ts-accent); }
#${SCRIPT_ID}-panel .ts-tab.active { background: var(--ts-accent); color: #fff; border-color: var(--ts-accent); }
#${SCRIPT_ID}-panel .ts-lists { flex: 1; overflow-y: auto; min-height: 0; padding: 2px; }
#${SCRIPT_ID}-panel .ts-lists::-webkit-scrollbar { width: 4px; }
#${SCRIPT_ID}-panel .ts-lists::-webkit-scrollbar-thumb { background: #ccc; border-radius: 2px; }
#${SCRIPT_ID}-panel .ts-lists::-webkit-scrollbar-track { background: transparent; }
#${SCRIPT_ID}-panel .ts-list { display: none; flex-direction: column; gap: 10px; }
#${SCRIPT_ID}-panel .ts-list.active { display: flex; }
#${SCRIPT_ID}-panel .ts-card {
    background: white; border-radius: 12px; padding: 14px;
    cursor: pointer; border: 2px solid transparent;
    box-shadow: 0 2px 8px rgba(0,0,0,0.04);
    transition: transform 0.25s cubic-bezier(0.25,0.8,0.25,1), box-shadow 0.25s ease, border-color 0.2s;
    position: relative;
}
#${SCRIPT_ID}-panel .ts-card:hover:not(.shop-owned):not(.shop-poor) {
    transform: translateY(-2px); box-shadow: 0 6px 20px rgba(0,0,0,0.1);
    border-color: var(--ts-accent);
}
#${SCRIPT_ID}-panel .ts-card.shop-owned { opacity: 0.4; cursor: default; filter: grayscale(0.3); }
#${SCRIPT_ID}-panel .ts-card.shop-owned:hover { transform: none; box-shadow: 0 2px 8px rgba(0,0,0,0.04); }
#${SCRIPT_ID}-panel .ts-card.shop-poor { cursor: not-allowed; border-color: #e0e0e0; }
#${SCRIPT_ID}-panel .ts-card-top { display: flex; align-items: center; gap: 10px; margin-bottom: 8px; }
#${SCRIPT_ID}-panel .ts-icon {
    width: 36px; height: 36px; border-radius: 10px;
    display: flex; align-items: center; justify-content: center;
    font-size: 1.1rem; flex-shrink: 0;
    background: #f1f2f6; color: var(--ts-secondary); transition: all 0.2s;
}
#${SCRIPT_ID}-panel .ts-card:hover:not(.shop-owned):not(.shop-poor) .ts-icon { background: var(--ts-accent); color: white; }
#${SCRIPT_ID}-panel .ts-icon.owned { background: #e8e8e8; color: #aaa; }
#${SCRIPT_ID}-panel .ts-info { flex: 1; min-width: 0; }
#${SCRIPT_ID}-panel .ts-name { font-weight: 700; font-size: 0.9rem; color: var(--ts-primary); margin-bottom: 1px; }
#${SCRIPT_ID}-panel .ts-cost { font-size: 0.75rem; font-weight: 700; color: var(--ts-secondary); }
#${SCRIPT_ID}-panel .ts-cost.cost-rp { color: var(--ts-danger); }
#${SCRIPT_ID}-panel .ts-desc { font-size: 0.78rem; color: var(--ts-secondary); line-height: 1.5; margin-bottom: 6px; }
#${SCRIPT_ID}-panel .ts-effect {
    font-size: 0.75rem; color: var(--ts-accent); line-height: 1.5;
    padding: 6px 8px; background: rgba(45,106,79,0.04);
    border-radius: 6px; border-left: 3px solid var(--ts-accent);
}
#${SCRIPT_ID}-panel .ts-card.shop-noslot {
    opacity: 0.45; cursor: not-allowed; filter: grayscale(0.2);
}
#${SCRIPT_ID}-panel .ts-card.shop-noslot:hover { transform: none; box-shadow: 0 2px 8px rgba(0,0,0,0.04); border-color: transparent; }
#${SCRIPT_ID}-panel .ts-card.shop-noslot .ts-cost { color: #999; }
#${SCRIPT_ID}-panel .ts-card.shop-poor:hover { transform: none; box-shadow: 0 2px 8px rgba(0,0,0,0.04); border-color: #e0e0e0; }
#${SCRIPT_ID}-panel .ts-card.shop-poor .ts-cost { color: #ccc; font-weight: 600; }

/* ========== 装备商店弹窗样式 ========== */
#${SCRIPT_ID}-panel .eqs-popup {
    width: min(860px, 94vw);
    max-height: 88vh;
}
#${SCRIPT_ID}-panel .eqs-tip {
    font-size: 0.8rem;
    line-height: 1.65;
    color: #3f4b55;
    padding: 10px 12px;
    border-radius: 12px;
    background: linear-gradient(135deg, rgba(45,106,79,0.08) 0%, rgba(45,106,79,0.12) 100%);
    border: 1px solid rgba(45,106,79,0.18);
    display: flex;
    align-items: center;
    gap: 8px;
}
#${SCRIPT_ID}-panel .eqs-tip i {
    color: var(--ts-accent, #2d6a4f);
    font-size: 1rem;
}
#${SCRIPT_ID}-panel .eqs-body {
    min-height: 0;
    display: flex;
    flex-direction: column;
    gap: 12px;
    flex: 1;
}
#${SCRIPT_ID}-panel .eqs-toolbar {
    display: flex;
    flex-direction: column;
    gap: 9px;
    flex-shrink: 0;
}
#${SCRIPT_ID}-panel .eqs-search-input {
    width: 100%;
    box-sizing: border-box;
    border: 1px solid #d6dcde;
    border-radius: 10px;
    padding: 11px 12px;
    font-size: 0.9rem;
    color: #2d3436;
    outline: none;
    background: #fff;
}
#${SCRIPT_ID}-panel .eqs-search-input:focus {
    border-color: var(--ts-accent, #2d6a4f);
    box-shadow: 0 0 0 3px rgba(45,106,79,0.1);
}
#${SCRIPT_ID}-panel .eqs-filter-row {
    display: flex;
    align-items: flex-start;
    gap: 10px;
}
#${SCRIPT_ID}-panel .eqs-filter-label {
    min-width: 56px;
    padding-top: 6px;
    font-size: 0.78rem;
    font-weight: 700;
    color: #5e6871;
}
#${SCRIPT_ID}-panel .eqs-chip-wrap {
    display: flex;
    flex-wrap: wrap;
    gap: 7px;
}
#${SCRIPT_ID}-panel .eqs-chip {
    border: 1px solid rgba(99,110,114,0.22);
    background: #fff;
    color: #58626a;
    border-radius: 999px;
    padding: 6px 11px;
    font-size: 0.76rem;
    font-weight: 700;
    cursor: pointer;
    transition: all 0.2s ease;
}
#${SCRIPT_ID}-panel .eqs-chip:hover {
    border-color: rgba(45,106,79,0.28);
    color: var(--ts-accent, #2d6a4f);
    transform: translateY(-1px);
}
#${SCRIPT_ID}-panel .eqs-chip.active {
    border-color: rgba(45,106,79,0.38);
    background: rgba(45,106,79,0.12);
    color: var(--ts-accent, #2d6a4f);
    box-shadow: 0 4px 12px rgba(45,106,79,0.12);
}
#${SCRIPT_ID}-panel .eqs-filter-hint {
    font-size: 0.76rem;
    color: #6e7a83;
    font-weight: 700;
}
#${SCRIPT_ID}-panel .eqs-list-wrap {
    flex: 1;
    min-height: 0;
    overflow-y: auto;
    padding-right: 3px;
}
#${SCRIPT_ID}-panel .eqs-list-wrap::-webkit-scrollbar {
    width: 4px;
}
#${SCRIPT_ID}-panel .eqs-list-wrap::-webkit-scrollbar-thumb {
    background: #c8ced2;
    border-radius: 2px;
}
#${SCRIPT_ID}-panel .eqs-list {
    display: grid;
    grid-template-columns: repeat(2, minmax(0, 1fr));
    gap: 10px;
}
#${SCRIPT_ID}-panel .eqs-card {
    background: #f4f6f7;
    border: 1px solid rgba(0,0,0,0.05);
    border-radius: 12px;
    padding: 11px 12px;
    display: flex;
    flex-direction: column;
    gap: 10px;
    transition: all 0.2s ease;
    align-self: start;
    cursor: pointer;
}
#${SCRIPT_ID}-panel .eqs-card:hover {
    background: #eef2f3;
}
#${SCRIPT_ID}-panel .eqs-card.expanded {
    background: #eef2f3;
}
#${SCRIPT_ID}-panel .eqs-card.shop-poor {
    border-color: rgba(99,110,114,0.15);
}
#${SCRIPT_ID}-panel .eqs-card.shop-poor .eqs-card-price {
    color: #8a8f94;
}
@media (min-width: 981px) {
    #${SCRIPT_ID}-panel .eqs-card.expanded-row {
        grid-column: 1 / -1;
    }
    #${SCRIPT_ID}-panel .eqs-card.hidden-row-peer {
        display: none;
    }
}
#${SCRIPT_ID}-panel .eqs-card-top {
    display: flex;
    align-items: flex-start;
    justify-content: space-between;
    gap: 12px;
}
#${SCRIPT_ID}-panel .eqs-card-main {
    min-width: 0;
    flex: 1;
    display: flex;
    flex-direction: column;
    gap: 6px;
}
#${SCRIPT_ID}-panel .eqs-card-name {
    font-size: 1.02rem;
    font-weight: 700;
    line-height: 1.35;
    word-break: break-word;
}
#${SCRIPT_ID}-panel .eqs-card-side {
    display: inline-flex;
    align-items: center;
    gap: 8px;
    flex-shrink: 0;
}
#${SCRIPT_ID}-panel .eqs-card-price {
    flex-shrink: 0;
    font-size: 0.92rem;
    font-weight: 700;
    color: #9b6700;
}
#${SCRIPT_ID}-panel .eqs-buy-btn {
    border: none;
    border-radius: 8px;
    padding: 6px 10px;
    font-size: 0.74rem;
    line-height: 1.2;
    font-weight: 700;
    white-space: nowrap;
    background: rgba(45,106,79,0.12);
    color: var(--ts-accent, #2d6a4f);
    cursor: pointer;
    display: inline-flex;
    align-items: center;
    gap: 4px;
    transition: all 0.2s ease;
}
#${SCRIPT_ID}-panel .eqs-buy-btn:hover:not(:disabled) {
    transform: translateY(-1px);
}
#${SCRIPT_ID}-panel .eqs-buy-btn.disabled,
#${SCRIPT_ID}-panel .eqs-buy-btn:disabled {
    background: rgba(99,110,114,0.12);
    color: #8a8f94;
    cursor: not-allowed;
}
#${SCRIPT_ID}-panel .eqs-expand-icon {
    font-size: 1rem;
    color: #6f7b85;
    transition: transform 0.2s ease, color 0.2s ease;
}
#${SCRIPT_ID}-panel .eqs-expand-icon.expanded {
    transform: rotate(180deg);
    color: var(--ts-accent, #2d6a4f);
}
#${SCRIPT_ID}-panel .eqs-meta {
    display: flex;
    flex-wrap: wrap;
    gap: 6px;
}
#${SCRIPT_ID}-panel .eqs-meta span {
    display: inline-flex;
    align-items: center;
    padding: 2px 8px;
    border-radius: 999px;
    border: 1px solid rgba(99,110,114,0.2);
    background: rgba(255,255,255,0.75);
    color: #65717a;
    font-size: 0.7rem;
    font-weight: 700;
    line-height: 1.4;
}
#${SCRIPT_ID}-panel .eqs-card-detail {
    background: linear-gradient(135deg, #f8f9fa, #fff);
    border-radius: 8px;
    border: 1px solid #edf0f2;
    padding: 11px 12px;
    font-size: 0.81rem;
    animation: eqsSlideDown 0.2s ease;
}
@keyframes eqsSlideDown {
    from {
        opacity: 0;
        transform: translateY(-4px);
    }
    to {
        opacity: 1;
        transform: translateY(0);
    }
}
#${SCRIPT_ID}-panel .eqs-detail-row {
    display: flex;
    align-items: flex-start;
    gap: 8px;
    padding: 6px 0;
    border-bottom: 1px dashed #e8ecef;
}
#${SCRIPT_ID}-panel .eqs-detail-row:last-of-type {
    border-bottom: none;
}
#${SCRIPT_ID}-panel .eqs-detail-row .label {
    color: #7a838b;
    font-weight: 600;
    min-width: 42px;
    flex-shrink: 0;
}
#${SCRIPT_ID}-panel .eqs-detail-row .value {
    color: #3d4751;
    font-weight: 500;
    line-height: 1.75;
    flex: 1;
    word-break: break-word;
}
#${SCRIPT_ID}-panel .eqs-detail-tags {
    display: inline-flex;
    flex-wrap: wrap;
    gap: 6px;
}
#${SCRIPT_ID}-panel .eqs-mini-tag {
    display: inline-flex;
    align-items: center;
    padding: 5px 9px;
    border-radius: 999px;
    background: #f4f6f7;
    color: #58626a;
    font-size: 0.74rem;
    font-weight: 600;
}
#${SCRIPT_ID}-panel .eqs-detail-main {
    margin-top: 8px;
    display: grid;
    grid-template-columns: repeat(2, minmax(0, 1fr));
    gap: 10px;
}
#${SCRIPT_ID}-panel .eqs-detail-block {
    padding: 8px 10px;
    border-radius: 8px;
    border: 1px solid transparent;
}
#${SCRIPT_ID}-panel .eqs-detail-block.effect {
    background: rgba(45,106,79,0.08);
    border-color: rgba(45,106,79,0.18);
}
#${SCRIPT_ID}-panel .eqs-detail-block.desc {
    background: rgba(0,0,0,0.03);
    border-color: rgba(99,110,114,0.12);
}
#${SCRIPT_ID}-panel .eqs-detail-block-title {
    font-size: 0.72rem;
    font-weight: 700;
    letter-spacing: 0.02em;
    color: #606a73;
    margin-bottom: 5px;
}
#${SCRIPT_ID}-panel .eqs-detail-block.effect .eqs-detail-block-title {
    color: var(--ts-accent, #2d6a4f);
}
#${SCRIPT_ID}-panel .eqs-detail-block-text {
    color: #3f4953;
    font-size: 0.82rem;
    line-height: 1.78;
    word-break: break-word;
    max-height: 12.5em;
    overflow-y: auto;
    padding-right: 4px;
}
#${SCRIPT_ID}-panel .eqs-empty {
    grid-column: 1 / -1;
}
#${SCRIPT_ID}-panel .eqs-empty,
#${SCRIPT_ID}-panel .eqs-status {
    border-radius: 12px;
    padding: 18px 14px;
    text-align: center;
    font-size: 0.82rem;
    color: #5c6971;
    background: rgba(99,110,114,0.08);
    border: 1px solid rgba(99,110,114,0.16);
    display: flex;
    flex-direction: column;
    align-items: center;
    justify-content: center;
    gap: 8px;
}
#${SCRIPT_ID}-panel .eqs-status.loading i {
    animation: ts-spin 0.9s linear infinite;
    color: #2563eb;
}
#${SCRIPT_ID}-panel .eqs-status.error {
    background: rgba(192,57,43,0.08);
    border-color: rgba(192,57,43,0.18);
    color: #9a2f24;
}
#${SCRIPT_ID}-panel .eqs-retry-btn {
    border: none;
    border-radius: 10px;
    background: var(--ts-accent, #2d6a4f);
    color: white;
    font-size: 0.78rem;
    font-weight: 700;
    padding: 8px 14px;
    cursor: pointer;
    display: inline-flex;
    align-items: center;
    gap: 5px;
    transition: all 0.2s ease;
}
#${SCRIPT_ID}-panel .eqs-retry-btn:hover {
    transform: translateY(-1px);
    background: var(--ts-accent-hover, #1b4332);
}
@media (max-width: 980px) {
    #${SCRIPT_ID}-panel .eqs-popup {
        width: min(520px, 95vw);
    }
    #${SCRIPT_ID}-panel .eqs-list {
        grid-template-columns: 1fr;
    }
    #${SCRIPT_ID}-panel .eqs-card-top {
        flex-direction: column;
        gap: 8px;
    }
    #${SCRIPT_ID}-panel .eqs-card-side {
        width: 100%;
        justify-content: flex-end;
        flex-wrap: wrap;
    }
    #${SCRIPT_ID}-panel .eqs-filter-row {
        flex-direction: column;
        gap: 6px;
    }
    #${SCRIPT_ID}-panel .eqs-filter-label {
        min-width: 0;
        padding-top: 0;
    }
    #${SCRIPT_ID}-panel .eqs-detail-main {
        grid-template-columns: 1fr;
    }
}

/* 自定义确认弹窗 — 挂载在 overlay 层 */
#${SCRIPT_ID}-popup > .ts-confirm {
    position: absolute; top: 0; left: 0; right: 0; bottom: 0;
    background: rgba(0,0,0,0.45); display: flex;
    align-items: center; justify-content: center;
    z-index: 2000;
}
#${SCRIPT_ID}-popup .ts-confirm-box {
    background: #fff; border-radius: 12px; padding: 20px 24px;
    box-shadow: 0 8px 30px rgba(0,0,0,0.25); max-width: 280px; text-align: center;
}
#${SCRIPT_ID}-popup .ts-confirm-msg {
    font-size: 0.85rem; color: #2d3436; line-height: 1.6; margin-bottom: 16px;
}
#${SCRIPT_ID}-popup .ts-confirm-btns { display: flex; gap: 10px; justify-content: center; }
#${SCRIPT_ID}-popup .ts-confirm-no {
    padding: 8px 20px; border-radius: 8px; border: 1px solid #ddd;
    background: #fff; color: #636e72; font-weight: 600; font-size: 0.82rem;
    cursor: pointer; transition: all 0.2s;
}
#${SCRIPT_ID}-popup .ts-confirm-no:hover { background: #f5f5f5; }
#${SCRIPT_ID}-popup .ts-confirm-yes {
    padding: 8px 20px; border-radius: 8px; border: none;
    background: #2d6a4f; color: #fff; font-weight: 600; font-size: 0.82rem;
    cursor: pointer; transition: all 0.2s;
}
#${SCRIPT_ID}-popup .ts-confirm-yes:hover { background: #1b4332; }

/* ========== 自定义特质区域 ========== */
#${SCRIPT_ID}-panel .ts-custom-section {
    padding: 12px;
    background: linear-gradient(135deg, #fff9e6 0%, #fff 100%);
    border: 2px dashed #d4a853;
    border-radius: 12px;
}
#${SCRIPT_ID}-panel .ts-custom-section.ts-custom-expertise {
    background: linear-gradient(135deg, #e8f5e9 0%, #fff 100%);
    border-color: var(--ts-accent, #2d6a4f);
}
#${SCRIPT_ID}-panel .ts-custom-expertise .ts-custom-header i { color: var(--ts-accent, #2d6a4f); }
#${SCRIPT_ID}-panel .ts-custom-expertise .ts-custom-add {
    background: linear-gradient(135deg, var(--ts-accent, #2d6a4f) 0%, #40916c 100%);
}
#${SCRIPT_ID}-panel .ts-custom-header {
    display: flex;
    align-items: center;
    gap: 6px;
    margin-bottom: 10px;
    font-size: 0.8rem;
    font-weight: 700;
    color: var(--ts-primary, #2d3436);
}
#${SCRIPT_ID}-panel .ts-custom-header i { color: #d4a853; font-size: 1rem; }
#${SCRIPT_ID}-panel .ts-custom-cost {
    margin-left: auto;
    font-size: 0.72rem;
    font-weight: 600;
    color: var(--ts-danger, #c0392b);
}
#${SCRIPT_ID}-panel .ts-custom-form { display: flex; flex-direction: column; gap: 8px; }
#${SCRIPT_ID}-panel .ts-custom-name,
#${SCRIPT_ID}-panel .ts-custom-effect {
    width: 100%;
    padding: 8px 10px;
    border: 1px solid #e0e0e0;
    border-radius: 8px;
    font-size: 0.82rem;
    outline: none;
    font-family: inherit;
    transition: border-color 0.2s;
    box-sizing: border-box;
    background: #fff;
    color: #2d3436;
}
#${SCRIPT_ID}-panel .ts-custom-name::placeholder,
#${SCRIPT_ID}-panel .ts-custom-effect::placeholder { color: #aaa; }
#${SCRIPT_ID}-panel .ts-custom-name:focus,
#${SCRIPT_ID}-panel .ts-custom-effect:focus { border-color: #d4a853; }
#${SCRIPT_ID}-panel .ts-custom-effect { resize: vertical; min-height: 50px; }
#${SCRIPT_ID}-panel .ts-custom-charcount {
    text-align: right;
    font-size: 0.68rem;
    color: #999;
}
#${SCRIPT_ID}-panel .ts-custom-add {
    background: linear-gradient(135deg, #d4a853 0%, #b8860b 100%);
    color: #fff;
    border: none;
    padding: 9px 16px;
    border-radius: 8px;
    cursor: pointer;
    font-weight: 600;
    font-size: 0.8rem;
    transition: all 0.2s;
}
#${SCRIPT_ID}-panel .ts-custom-add:hover { opacity: 0.9; }

/* ========== 命运之轮区域 ========== */
#${SCRIPT_ID}-panel .ts-list[data-cat="ai-gen"] {
    flex-direction: column; gap: 12px;
}
#${SCRIPT_ID}-panel .ts-fate-banner {
    text-align: center; padding: 16px 12px;
    background: linear-gradient(135deg, #1a1a2e 0%, #16213e 50%, #0f3460 100%);
    border-radius: 12px; color: #e0d4f5;
}
#${SCRIPT_ID}-panel .ts-fate-glyph {
    font-size: 2rem; color: #f0c040; margin-bottom: 6px;
    text-shadow: 0 0 12px rgba(240,192,64,0.6);
}
#${SCRIPT_ID}-panel .ts-fate-text {
    font-size: 0.78rem; line-height: 1.7; color: #b8c0d0; letter-spacing: 0.3px;
}
#${SCRIPT_ID}-panel .ts-ai-generate {
    width: 100%; padding: 11px 16px; border: none; border-radius: 10px; cursor: pointer;
    font-weight: 600; font-size: 0.82rem; color: #f0e6d2;
    background: linear-gradient(135deg, #1a1a2e 0%, #2d1b69 100%);
    border: 1px solid #3d2b7a;
    transition: all 0.2s; display: flex; align-items: center; justify-content: center; gap: 6px;
    letter-spacing: 0.5px;
}
#${SCRIPT_ID}-panel .ts-ai-generate:hover { background: linear-gradient(135deg, #2d1b69 0%, #4a2d8a 100%); }
#${SCRIPT_ID}-panel .ts-ai-generate:disabled {
    opacity: 0.7; cursor: not-allowed;
}
#${SCRIPT_ID}-panel .ts-ai-generate .ts-ai-spinner {
    display: inline-block; width: 14px; height: 14px; border: 2px solid rgba(255,255,255,0.3);
    border-top-color: #fff; border-radius: 50%; animation: ts-spin 0.8s linear infinite;
}
@keyframes ts-spin { to { transform: rotate(360deg); } }
#${SCRIPT_ID}-panel .ts-ai-results {
    flex-direction: column; gap: 8px; margin-top: 4px;
}
#${SCRIPT_ID}-panel .ts-ai-card {
    padding: 10px 12px; border-radius: 10px;
    background: linear-gradient(135deg, #fafafa 0%, #fff 100%);
    border: 1px solid #e8e0f0; cursor: pointer; transition: all 0.2s;
}
#${SCRIPT_ID}-panel .ts-ai-card:hover {
    border-color: #b8a9d4; box-shadow: 0 2px 12px rgba(45,27,105,0.1); transform: translateY(-1px);
}
#${SCRIPT_ID}-panel .ts-ai-card-top { display: flex; align-items: center; gap: 8px; margin-bottom: 6px; }
#${SCRIPT_ID}-panel .ts-ai-card-icon {
    width: 32px; height: 32px; border-radius: 8px; display: flex; align-items: center; justify-content: center;
    font-size: 1rem; flex-shrink: 0;
    background: linear-gradient(135deg, #1a1a2e, #2d1b69); color: #f0c040;
}
#${SCRIPT_ID}-panel .ts-ai-card-info { flex: 1; min-width: 0; }
#${SCRIPT_ID}-panel .ts-ai-card-name { font-weight: 700; font-size: 0.85rem; color: var(--ts-primary); }
#${SCRIPT_ID}-panel .ts-ai-card-cost { font-size: 0.72rem; font-weight: 600; color: var(--ts-danger); }
#${SCRIPT_ID}-panel .ts-ai-card-desc { font-size: 0.75rem; color: #636e72; line-height: 1.4; margin-bottom: 4px; }
#${SCRIPT_ID}-panel .ts-ai-card-effect {
    font-size: 0.73rem; color: #4a3580; line-height: 1.4;
    padding: 5px 7px; background: rgba(45,27,105,0.05);
    border-radius: 5px; border-left: 3px solid #6c5ce7;
}

/* ========== 通用确认弹窗（panel 层级） ========== */
#${SCRIPT_ID}-panel > .rpg-confirm-overlay {
    position: absolute; top: 0; left: 0; right: 0; bottom: 0;
    background: rgba(0,0,0,0.45); display: flex;
    align-items: center; justify-content: center;
    z-index: 3000; border-radius: 20px;
}
#${SCRIPT_ID}-panel > .rpg-confirm-overlay .rpg-confirm-box {
    background: #fff; border-radius: 12px; padding: 20px 24px;
    box-shadow: 0 8px 30px rgba(0,0,0,0.25); max-width: 320px; width: min(88vw, 320px); text-align: center;
}
#${SCRIPT_ID}-panel > .rpg-confirm-overlay .rpg-confirm-msg {
    font-size: 0.92rem; color: #20272b; font-weight: 600; line-height: 1.65; margin-bottom: 18px; max-height: min(58vh, 360px); overflow-y: auto;
}
#${SCRIPT_ID}-panel > .rpg-confirm-overlay .scenario-confirm-title {
    display: block; font-size: 1rem; line-height: 1.5; color: #20272b; font-weight: 800;
}
#${SCRIPT_ID}-panel > .rpg-confirm-overlay .scenario-confirm-detail {
    display: flex; align-items: flex-start; gap: 8px; margin-top: 12px; padding: 11px 12px;
    border: 1px solid #cfd8e3; border-radius: 9px; background: #f3f6fa;
    color: #27343f; font-size: 0.82rem; font-weight: 400; line-height: 1.65; text-align: left;
    overflow-wrap: anywhere;
}
#${SCRIPT_ID}-panel > .rpg-confirm-overlay .scenario-confirm-detail > i {
    flex: 0 0 auto; margin-top: 2px; color: #405f84; font-size: 1rem;
}
#${SCRIPT_ID}-panel > .rpg-confirm-overlay .scenario-confirm-detail b {
    color: #1c2b38; font-weight: 600;
}
#${SCRIPT_ID}-panel > .rpg-confirm-overlay .rpg-confirm-btns { display: flex; gap: 10px; justify-content: center; }
#${SCRIPT_ID}-panel > .rpg-confirm-overlay .rpg-confirm-no {
    padding: 8px 20px; border-radius: 8px; border: 1px solid #ddd;
    background: #fff; color: #636e72; font-weight: 600; font-size: 0.82rem;
    cursor: pointer; transition: all 0.2s;
}
#${SCRIPT_ID}-panel > .rpg-confirm-overlay .rpg-confirm-no:hover { background: #f5f5f5; }
#${SCRIPT_ID}-panel > .rpg-confirm-overlay .rpg-confirm-yes {
    padding: 8px 20px; border-radius: 8px; border: none;
    background: #2d6a4f; color: #fff; font-weight: 600; font-size: 0.82rem;
    cursor: pointer; transition: all 0.2s;
}
#${SCRIPT_ID}-panel > .rpg-confirm-overlay .rpg-confirm-yes:hover { background: #1b4332; }

/* ========== 面板内 Toast 提示 ========== */
#${SCRIPT_ID}-panel .rpg-toast {
    position: absolute; top: 16px; left: 50%; transform: translateX(-50%) translateY(-20px);
    z-index: 5000; display: flex; align-items: center; gap: 6px;
    padding: 8px 16px; border-radius: 8px; font-size: 0.8rem; font-weight: 600;
    box-shadow: 0 4px 16px rgba(0,0,0,0.18); opacity: 0; transition: all 0.3s ease;
    pointer-events: none; white-space: nowrap; max-width: 90%;
}
#${SCRIPT_ID}-panel .rpg-toast.show { opacity: 1; transform: translateX(-50%) translateY(0); }
#${SCRIPT_ID}-panel .rpg-toast-success { background: #d4edda; color: #155724; border: 1px solid #c3e6cb; }
#${SCRIPT_ID}-panel .rpg-toast-error { background: #f8d7da; color: #721c24; border: 1px solid #f5c6cb; }
#${SCRIPT_ID}-panel .rpg-toast-warning { background: #fff3cd; color: #856404; border: 1px solid #ffeeba; }
#${SCRIPT_ID}-panel .rpg-toast-info { background: #d1ecf1; color: #0c5460; border: 1px solid #bee5eb; }


/* ========== 副本行动卷轴弹窗 ========== */
#${SCRIPT_ID}-popup.scenario-ledger-popup { padding:12px; }
#${SCRIPT_ID}-panel .race-chess-card.scenario-ledger-card { width:min(375px,calc(100vw - 24px)); height:min(737px,calc(100vh - 24px)); height:min(737px,calc(100dvh - 24px)); max-height:none; border-radius:24px; background:#f7f4ed; border:1px solid rgba(86,68,45,.16); box-shadow:0 24px 70px rgba(37,31,51,.28); }
#${SCRIPT_ID}-panel .scenario-ledger-header { display:flex; align-items:center; gap:14px; padding:20px 52px 18px 20px; color:#fffaf0; background:radial-gradient(circle at 88% 18%,rgba(255,255,255,.13),transparent 28%),linear-gradient(135deg,#26384d 0%,#4e456d 58%,#75555f 100%); border-bottom:1px solid rgba(255,255,255,.1); }
#${SCRIPT_ID}-panel .scenario-ledger-emblem { width:50px; height:50px; flex:0 0 auto; border-radius:14px; display:grid; place-items:center; font-size:1.65rem; color:#ffe6a8; background:rgba(12,18,28,.28); border:1px solid rgba(255,230,168,.32); box-shadow:inset 0 0 18px rgba(255,230,168,.08); }
#${SCRIPT_ID}-panel .scenario-ledger-kicker { font:700 .62rem/1 var(--font-tech); letter-spacing:1.8px; opacity:.7; }
#${SCRIPT_ID}-panel .scenario-ledger-header h2 { margin:5px 0 3px; font-size:1.2rem; line-height:1.1; }
#${SCRIPT_ID}-panel .scenario-ledger-header p { margin:0; font-size:.76rem; opacity:.78; }
#${SCRIPT_ID}-panel .race-chess-card.scenario-ledger-card .scenario-ledger-close { position:absolute !important; top:14px; right:14px; width:34px; height:34px; color:#fff; background:rgba(24,28,39,.38); border:1px solid rgba(255,255,255,.62); box-shadow:0 3px 12px rgba(0,0,0,.22); backdrop-filter:blur(6px); -webkit-backdrop-filter:blur(6px); z-index:50; }
#${SCRIPT_ID}-panel .race-chess-card.scenario-ledger-card .scenario-ledger-close:hover { color:#fff; background:#e94560; border-color:rgba(255,255,255,.72); transform:rotate(90deg) scale(1.05); }
#${SCRIPT_ID}-panel .race-chess-card.scenario-ledger-card .scenario-ledger-close i { font-size:22px; line-height:1; }
#${SCRIPT_ID}-panel .scenario-tabs { display:grid; grid-template-columns:1fr 1fr; padding:9px 12px 0; gap:8px; background:#eee8dc; }
#${SCRIPT_ID}-panel .scenario-tab { border:0; border-radius:10px 10px 0 0; padding:10px 12px; cursor:pointer; display:flex; align-items:center; justify-content:center; gap:7px; color:#6c655d; background:rgba(255,255,255,.42); font-size:.82rem; font-weight:700; }
#${SCRIPT_ID}-panel .scenario-tab span { font:700 .68rem/1 var(--font-tech); padding:3px 6px; border-radius:999px; background:rgba(0,0,0,.07); }
#${SCRIPT_ID}-panel .scenario-tab.active { color:#35445c; background:#f7f4ed; box-shadow:0 -2px 10px rgba(60,49,38,.06); }
#${SCRIPT_ID}-panel .scenario-ledger-body { min-height:0; flex:1; overflow:hidden; }
#${SCRIPT_ID}-panel .scenario-pane { display:none; height:100%; min-height:0; }
#${SCRIPT_ID}-panel .scenario-pane.active { display:flex; flex-direction:column; }
#${SCRIPT_ID}-panel .scenario-original-launcher { margin:12px 14px 4px; padding:12px; border:1px solid rgba(108,95,143,.22); border-radius:14px; background:linear-gradient(135deg,rgba(83,107,139,.09),rgba(108,95,143,.13)); box-shadow:0 3px 10px rgba(62,60,105,.08); }
#${SCRIPT_ID}-panel .scenario-original-heading { display:flex; align-items:center; justify-content:space-between; gap:10px; margin-bottom:9px; color:#4e456d; }
#${SCRIPT_ID}-panel .scenario-original-heading span { font-size:.8rem; font-weight:800; }
#${SCRIPT_ID}-panel .scenario-original-heading small { color:#81796f; font-size:.64rem; }
#${SCRIPT_ID}-panel .scenario-original-controls { display:grid; grid-template-columns:minmax(0,1fr) auto; gap:8px; }
#${SCRIPT_ID}-panel .scenario-original-theme-select { min-width:0; height:34px; padding:0 30px 0 10px; border:1px solid #d6cec3; border-radius:8px; color:#4c4650; background:#fffaf3; font-size:.72rem; outline:none; }
#${SCRIPT_ID}-panel .scenario-original-theme-select:focus { border-color:#6c5f8f; box-shadow:0 0 0 2px rgba(108,95,143,.12); }
#${SCRIPT_ID}-panel .scenario-original-start-btn { height:34px; padding:0 12px; border:0; border-radius:8px; color:#fff; background:linear-gradient(135deg,#78558c,#a35e7b); cursor:pointer; font-size:.72rem; font-weight:800; white-space:nowrap; }
#${SCRIPT_ID}-panel .scenario-original-start-btn:hover:not(:disabled) { filter:brightness(1.08); transform:translateY(-1px); }
#${SCRIPT_ID}-panel .scenario-original-start-btn:disabled,#${SCRIPT_ID}-panel .scenario-original-theme-select:disabled { opacity:.52; cursor:default; }
#${SCRIPT_ID}-panel .scenario-next-btn { margin:12px 14px 8px; padding:12px 15px; border:1px solid transparent; border-radius:12px; color:#fff; cursor:pointer; display:flex; align-items:center; justify-content:space-between; gap:12px; text-align:left; box-shadow:0 3px 10px rgba(62,60,105,.18); }
#${SCRIPT_ID}-panel .scenario-next-btn.scenario-start-btn { background:linear-gradient(135deg,#536b8b,#6c5f8f); }
#${SCRIPT_ID}-panel .scenario-next-btn:hover { border-color:rgba(255,255,255,.28); transform:translateY(-1px); box-shadow:0 5px 13px rgba(62,60,105,.24); }
#${SCRIPT_ID}-panel .scenario-next-btn .scenario-next-copy { display:flex; flex-direction:row; align-items:baseline; gap:10px; min-width:0; }
#${SCRIPT_ID}-panel .scenario-next-btn small { flex:0 0 auto; padding:0; border-radius:0; color:rgba(255,255,255,.76); background:transparent; font-size:.72rem; line-height:1.35; font-weight:400; letter-spacing:0; }
#${SCRIPT_ID}-panel .scenario-next-btn b { min-width:0; overflow:hidden; text-overflow:ellipsis; white-space:nowrap; color:#fff; font-size:.9rem; line-height:1.4; font-weight:500; }
#${SCRIPT_ID}-panel .scenario-next-btn > i { flex:0 0 auto; color:#ffe6a8; font-size:1.15rem; }
#${SCRIPT_ID}-panel .scenario-current-strip { margin:12px 14px 8px; padding:10px 13px; border-radius:11px; display:flex; align-items:center; gap:8px; color:#6b3e2f; background:#f9e5d8; font-size:.78rem; }
#${SCRIPT_ID}-panel .scenario-current-strip.completed-all { color:#35624d; background:#dff1e7; }
#${SCRIPT_ID}-panel .scenario-current-card { flex-shrink:0; margin:12px 14px 8px; padding:12px 14px; border:1px solid #dcc9b8; border-radius:12px; background:linear-gradient(135deg,#fffaf2,#f5eadf); color:#674f3e; }
#${SCRIPT_ID}-panel .scenario-current-item + .scenario-current-item { margin-top:12px; padding-top:12px; border-top:1px solid #ded7cc; }
#${SCRIPT_ID}-panel .scenario-current-heading { display:flex; align-items:center; justify-content:space-between; gap:8px; margin-bottom:7px; font-size:.68rem; }
#${SCRIPT_ID}-panel .scenario-current-heading > span { display:inline-flex; align-items:center; gap:5px; }
#${SCRIPT_ID}-panel .scenario-current-heading em { flex-shrink:0; font-style:normal; font-size:.62rem; padding:3px 7px; border-radius:5px; background:#ead8c4; }
#${SCRIPT_ID}-panel .scenario-current-name { display:block; font-size:.86rem; font-weight:700; line-height:1.5; overflow-wrap:anywhere; }
#${SCRIPT_ID}-panel .scenario-current-actions { display:flex; align-items:center; gap:8px; margin-top:10px; }
#${SCRIPT_ID}-panel .scenario-chapter-action { display:inline-flex; align-items:center; justify-content:center; gap:5px; min-height:34px; padding:6px 12px; border:1px solid transparent; border-radius:7px; font-size:.72rem; font-weight:600; cursor:pointer; }
#${SCRIPT_ID}-panel .scenario-toggle-action { flex:1; color:#fff; background:#596477; }
#${SCRIPT_ID}-panel .scenario-end-action { color:#925b50; border-color:#d9c3b9; background:transparent; }
#${SCRIPT_ID}-panel .scenario-chapter-action:hover:not(:disabled) { filter:brightness(1.08); }
#${SCRIPT_ID}-panel .scenario-chapter-action:disabled { opacity:.5; cursor:default; }
#${SCRIPT_ID}-panel .scenario-current-card.is-paused { color:#616878; border-color:#ced2dc; background:linear-gradient(135deg,#f7f8fc,#ebeef5); }
#${SCRIPT_ID}-panel .scenario-current-card.is-paused .scenario-current-heading em { background:#dde2ed; }
#${SCRIPT_ID}-panel .scenario-entry.paused { border-color:#c6ccd8; background:#f0f2f8; }
#${SCRIPT_ID}-panel .scenario-entry.paused .scenario-status { color:#6e7892; }
#${SCRIPT_ID}-panel .scenario-scroll-badge.has-paused { color:#7e899f; }
#${SCRIPT_ID}-panel .scenario-list { flex:1; min-height:0; overflow-y:auto; overscroll-behavior:contain; touch-action:pan-y; -webkit-overflow-scrolling:touch; padding:4px 12px 12px; }
#${SCRIPT_ID}-panel .scenario-list::-webkit-scrollbar { width:5px; }
#${SCRIPT_ID}-panel .scenario-list::-webkit-scrollbar-thumb { background:#c9c0b3; border-radius:5px; }
#${SCRIPT_ID}-panel .scenario-entry { margin:5px 0; border:1px solid #ddd5c9; border-radius:11px; overflow:hidden; background:rgba(255,255,255,.72); }
#${SCRIPT_ID}-panel .scenario-entry.running { border-color:#d69b78; background:#fff5ed; }
#${SCRIPT_ID}-panel .scenario-entry.completed { border-color:#b8d4c3; background:#f2faf5; }
#${SCRIPT_ID}-panel .scenario-entry.locked { border-color:#dedbd5; background:#f1efeb; opacity:.72; }
#${SCRIPT_ID}-panel .scenario-entry.locked .scenario-entry-main { cursor:pointer; }
#${SCRIPT_ID}-panel .scenario-entry.locked .scenario-status { color:#8d8983; }
#${SCRIPT_ID}-panel .scenario-entry.locked.unlockable { border-color:#cbb7dd; background:#f6f1fa; opacity:.9; }
#${SCRIPT_ID}-panel .scenario-entry.locked.unlockable .scenario-status { color:#7a5c9c; }
#${SCRIPT_ID}-panel .scenario-entry-main { width:100%; border:0; background:transparent; cursor:pointer; padding:10px; display:grid; grid-template-columns:30px minmax(0,1fr) auto 18px; align-items:center; gap:9px; text-align:left; color:#3c3935; }
#${SCRIPT_ID}-panel .scenario-entry-main:hover { background:rgba(82,72,60,.045); }
#${SCRIPT_ID}-panel .scenario-order { width:28px; height:28px; border-radius:8px; display:grid; place-items:center; color:#6e6252; background:#eee7da; font:700 .68rem/1 var(--font-tech); }
#${SCRIPT_ID}-panel .scenario-entry-copy { min-width:0; display:flex; flex-direction:column; gap:3px; }
#${SCRIPT_ID}-panel .scenario-entry-copy strong { overflow:hidden; text-overflow:ellipsis; white-space:nowrap; font-size:.82rem; }
#${SCRIPT_ID}-panel .scenario-entry-copy small { overflow:hidden; text-overflow:ellipsis; white-space:nowrap; color:#8a8176; font-size:.66rem; }
#${SCRIPT_ID}-panel .scenario-status { display:inline-flex; align-items:center; gap:4px; white-space:nowrap; font-size:.67rem; font-weight:700; color:#8a8176; }
#${SCRIPT_ID}-panel .scenario-entry.running .scenario-status { color:#c05e3c; }
#${SCRIPT_ID}-panel .scenario-entry.completed .scenario-status { color:#38805d; }
#${SCRIPT_ID}-panel .scenario-expand-icon { color:#8d847a; transition:transform .2s; }
#${SCRIPT_ID}-panel .scenario-entry.expanded .scenario-expand-icon { transform:rotate(180deg); }
#${SCRIPT_ID}-panel .scenario-outline { display:none; padding:0 12px 12px 49px; border-top:1px dashed #ddd2c1; }
#${SCRIPT_ID}-panel .scenario-entry.expanded .scenario-outline { display:block; }
#${SCRIPT_ID}-panel .scenario-outline-title { margin-top:10px; color:#655a4c; font-size:.7rem; font-weight:700; }
#${SCRIPT_ID}-panel .scenario-outline p { margin:6px 0 10px; color:#625d56; font-size:.76rem; line-height:1.65; }
#${SCRIPT_ID}-panel .scenario-grade { min-width:23px; height:23px; padding:0 5px; border-radius:7px; display:inline-grid; place-items:center; font:800 .72rem/1 var(--font-tech); color:#fff; box-shadow:0 2px 5px rgba(0,0,0,.14); }
#${SCRIPT_ID}-panel .scenario-grade.grade-s { background:linear-gradient(135deg,#7c3aed,#e056fd); }
#${SCRIPT_ID}-panel .scenario-grade.grade-a { background:linear-gradient(135deg,#d68910,#f4c542); }
#${SCRIPT_ID}-panel .scenario-grade.grade-b { background:linear-gradient(135deg,#2471a3,#5dade2); }
#${SCRIPT_ID}-panel .scenario-grade.grade-c { background:linear-gradient(135deg,#27845c,#58b987); }
#${SCRIPT_ID}-panel .scenario-grade.grade-d { background:linear-gradient(135deg,#6c757d,#9aa0a6); }
#${SCRIPT_ID}-panel .scenario-grade.grade-e { background:linear-gradient(135deg,#8d6e63,#bcaaa4); }
#${SCRIPT_ID}-panel .scenario-grade.grade-f { background:linear-gradient(135deg,#8e2430,#d14b5a); }
#${SCRIPT_ID}-panel .scenario-rating-card { margin:8px 0 11px; padding:10px; border-radius:10px; color:#45413c; background:linear-gradient(135deg,#f0ebff,#fff8e6); border:1px solid #d8caef; }
#${SCRIPT_ID}-panel .scenario-rating-head { display:flex; align-items:center; justify-content:space-between; gap:8px; margin-bottom:8px; font-size:.73rem; font-weight:800; color:#5d4b79; }
#${SCRIPT_ID}-panel .scenario-rating-head em { font-size:.68rem; color:#958b9f; font-style:normal; }
#${SCRIPT_ID}-panel .scenario-rating-grid { display:grid; grid-template-columns:1fr 1fr; gap:6px; }
#${SCRIPT_ID}-panel .scenario-rating-grid > div { min-width:0; padding:7px 8px; border-radius:7px; background:rgba(255,255,255,.68); display:flex; flex-direction:column; gap:3px; }
#${SCRIPT_ID}-panel .scenario-rating-grid span { color:#8a7e91; font-size:.62rem; }
#${SCRIPT_ID}-panel .scenario-rating-grid b { color:#514a55; font-size:.7rem; line-height:1.45; font-weight:600; overflow-wrap:anywhere; }
#${SCRIPT_ID}-panel .scenario-rating-card blockquote { margin:8px 0 0; padding:7px 9px; border-left:3px solid #8e72bc; border-radius:0 7px 7px 0; color:#655c69; background:rgba(255,255,255,.55); font-size:.7rem; line-height:1.55; }
#${SCRIPT_ID}-panel .scenario-rating-card.missing { display:flex; align-items:center; gap:7px; color:#8a8176; background:#f2eee7; border-color:#ddd5c9; font-size:.68rem; }
#${SCRIPT_ID}-panel .scenario-start-btn { border:0; border-radius:8px; padding:7px 12px; color:white; background:linear-gradient(135deg,#536b8b,#6c5f8f); cursor:pointer; font-size:.73rem; font-weight:700; }
#${SCRIPT_ID}-panel .scenario-start-btn:hover:not(:disabled) { filter:brightness(1.08); }
#${SCRIPT_ID}-panel .scenario-start-btn:disabled { color:#8d8983; background:#ddd9d2; cursor:default; }
#${SCRIPT_ID}-panel .scenario-start-btn.scenario-unlock-btn { background:linear-gradient(135deg,#8a6fb0,#a76f8c); }
#${SCRIPT_ID}-panel .scenario-scroll-badge.sea-scroll-badge { color:#826d49; }
#${SCRIPT_ID}-panel .scenario-scroll-badge.sea-scroll-badge:hover { color:#3d777a; }
#${SCRIPT_ID}-panel .scenario-scroll-badge.sea-scroll-badge.has-running { color:#a46d42; }
#${SCRIPT_ID}-panel .sea-scroll-badge .scenario-scroll-icon { filter:drop-shadow(0 1px 1px rgba(38,39,30,.4)); }
#${SCRIPT_ID}-panel .sea-ledger-popup .scenario-ledger-card { background:#f4f0e5; border-color:#a89b7e; }
#${SCRIPT_ID}-panel .sea-ledger-popup .scenario-ledger-header { background:radial-gradient(circle at 92% 5%,rgba(181,150,93,.2),transparent 48%),linear-gradient(135deg,#162c32,#28464b 57%,#456165); }
#${SCRIPT_ID}-panel .sea-ledger-popup .scenario-ledger-emblem { color:#e7c795; border-color:rgba(218,182,115,.45); }
#${SCRIPT_ID}-panel .sea-ledger-popup .scenario-tabs { background:#e9e3d5; }
#${SCRIPT_ID}-panel .sea-ledger-popup .scenario-tab.active { color:#2c5558; background:#f4f0e5; }
#${SCRIPT_ID}-panel .sea-ledger-popup .scenario-entry.running { border-color:#aa8760; }
#${SCRIPT_ID}-panel .sea-ledger-popup .scenario-current-card:not(.is-paused) { border-color:#b8b59a; background:linear-gradient(135deg,#f6f3e8,#e5ede7); color:#365759; }
#${SCRIPT_ID}-panel .sea-ledger-popup .scenario-current-card:not(.is-paused) .scenario-current-heading em { background:#d5e3da; }
#${SCRIPT_ID}-panel .sea-ledger-popup .scenario-toggle-action { background:#386d69; }
#${SCRIPT_ID}-panel .sea-ledger-popup .scenario-start-btn { background:linear-gradient(135deg,#2c6263,#3f7772); }
#${SCRIPT_ID}-panel .sea-ledger-popup .scenario-start-btn.scenario-unlock-btn { background:linear-gradient(135deg,#816744,#a18662); }
#${SCRIPT_ID}-panel .sea-ledger-popup .scenario-ledger-footer { background:#e9e3d5; border-color:#cfc5b2; }
#${SCRIPT_ID}-panel .scenario-ledger-footer { padding:9px 14px; border-top:1px solid #ded7cc; color:#81796f; background:#efeae1; font-size:.67rem; line-height:1.35; }
@media (max-width:599px) { #${SCRIPT_ID}-popup.scenario-ledger-popup { padding:10px; } #${SCRIPT_ID}-panel .race-chess-card.scenario-ledger-card { width:calc(100vw - 20px); height:calc(100vh - 20px); height:calc(100dvh - 20px); border-radius:20px; } }
@media (max-width:540px) { #${SCRIPT_ID}-panel .scenario-entry-main { grid-template-columns:28px minmax(0,1fr) 18px; } #${SCRIPT_ID}-panel .scenario-status { grid-column:2; justify-self:start; } #${SCRIPT_ID}-panel .scenario-expand-icon { grid-column:3; grid-row:1 / span 2; } #${SCRIPT_ID}-panel .scenario-outline { padding-left:12px; } }

/* ========== 末日时钟弹窗样式 ========== */
#${SCRIPT_ID}-panel .doom-clock-popup .doom-section-title {
    padding: 12px 20px 6px;
    font-size: 0.8rem;
    font-weight: 700;
    color: #636E72;
}
#${SCRIPT_ID}-panel .doom-clock-popup .doom-deed {
    display: flex;
    align-items: center;
    gap: 8px;
    padding: 6px 20px;
    font-size: 0.85rem;
    color: #2D3436;
}
#${SCRIPT_ID}-panel .doom-clock-popup .doom-deed i { color: #e6a23c; }
#${SCRIPT_ID}-panel .doom-clock-popup .doom-deed-empty { color: #b2bec3; font-style: italic; }

/* —— 末日时钟专属头部（替代通用紫色，营造劫世氛围） —— */
#${SCRIPT_ID}-panel .doom-clock-popup .race-chess-header {
    position: relative;
    padding: 20px 20px 18px;
    overflow: hidden;
    color: #f4ecdd;
    border-bottom: 1px solid rgba(255, 255, 255, 0.08);
    box-shadow: inset 0 -1px 0 rgba(0, 0, 0, 0.25);
    background:
        radial-gradient(130% 150% at 88% -20%, rgba(192, 57, 43, 0.42) 0%, rgba(192, 57, 43, 0) 48%),
        radial-gradient(100% 130% at -10% 120%, rgba(184, 134, 11, 0.26) 0%, rgba(184, 134, 11, 0) 52%),
        linear-gradient(140deg, #1b1530 0%, #34204c 46%, #4a2347 100%);
}
#${SCRIPT_ID}-panel .doom-clock-popup .doom-header-glow {
    position: absolute;
    right: -28px;
    top: -34px;
    width: 132px;
    height: 132px;
    border-radius: 50%;
    border: 1px solid rgba(255, 255, 255, 0.06);
    box-shadow: inset 0 0 0 9px rgba(255, 255, 255, 0.03);
    pointer-events: none;
}
#${SCRIPT_ID}-panel .doom-clock-popup .doom-state-tag {
    position: absolute;
    top: 50%;
    right: 18px;
    transform: translateY(-50%);
    z-index: 2;
    font-size: 0.66rem;
    font-weight: 700;
    letter-spacing: 0.5px;
    padding: 3px 10px;
    border-radius: 999px;
    color: var(--dc, #b9a7e8);
    background: rgba(0, 0, 0, 0.24);
    border: 1px solid currentColor;
    box-shadow: 0 0 8px -2px currentColor;
}
#${SCRIPT_ID}-panel .doom-clock-popup .doom-clock-main {
    position: relative;
    z-index: 1;
    display: flex;
    align-items: center;
    gap: 16px;
}
#${SCRIPT_ID}-panel .doom-clock-popup .doom-clock-dial {
    position: relative;
    width: 60px;
    height: 60px;
    flex: 0 0 auto;
}
#${SCRIPT_ID}-panel .doom-clock-popup .doom-ring {
    position: absolute;
    inset: 0;
    width: 60px;
    height: 60px;
    transform: rotate(-90deg);
}
#${SCRIPT_ID}-panel .doom-clock-popup .doom-ring-track {
    fill: none;
    stroke: rgba(255, 255, 255, 0.13);
    stroke-width: 3;
}
#${SCRIPT_ID}-panel .doom-clock-popup .doom-ring-fill {
    fill: none;
    stroke-width: 3;
    stroke-linecap: round;
    filter: drop-shadow(0 0 4px currentColor);
    transition: stroke-dashoffset 0.6s ease;
}
#${SCRIPT_ID}-panel .doom-clock-popup .doom-face-svg {
    position: absolute;
    inset: 0;
    margin: auto;
    width: 40px;
    height: 40px;
}
#${SCRIPT_ID}-panel .doom-clock-popup .doom-rim {
    fill: rgba(0, 0, 0, 0.20);
    stroke: rgba(255, 255, 255, 0.55);
    stroke-width: 1.2;
}
#${SCRIPT_ID}-panel .doom-clock-popup .doom-tick {
    stroke: rgba(255, 255, 255, 0.45);
    stroke-width: 0.6;
}
#${SCRIPT_ID}-panel .doom-clock-popup .doom-tick.major {
    stroke: rgba(255, 255, 255, 0.82);
    stroke-width: 0.9;
}
#${SCRIPT_ID}-panel .doom-clock-popup .doom-hand {
    stroke-width: 1.6;
    stroke-linecap: round;
    filter: drop-shadow(0 0 3px currentColor);
    transition: transform 0.6s ease;
}
#${SCRIPT_ID}-panel .doom-clock-popup .doom-clock-meta {
    flex: 1;
    min-width: 0;
    line-height: 1.45;
}
#${SCRIPT_ID}-panel .doom-clock-popup .doom-clock-points {
    display: flex;
    align-items: baseline;
    gap: 4px;
    font-size: 1.02rem;
    font-weight: 700;
}
#${SCRIPT_ID}-panel .doom-clock-popup .doom-clock-points b {
    font-family: var(--font-tech);
    font-size: 1.5rem;
    font-weight: 800;
    line-height: 1;
}
#${SCRIPT_ID}-panel .doom-clock-popup .doom-clock-points span {
    font-size: 0.74rem;
    opacity: 0.6;
    font-weight: 600;
}
#${SCRIPT_ID}-panel .doom-clock-popup .doom-clock-state {
    margin-top: 1px;
    font-size: 0.8rem;
    opacity: 0.88;
}
#${SCRIPT_ID}-panel .doom-clock-popup .doom-clock-bar {
    margin-top: 8px;
    height: 5px;
    border-radius: 3px;
    background: rgba(255, 255, 255, 0.14);
    overflow: hidden;
}
#${SCRIPT_ID}-panel .doom-clock-popup .doom-clock-bar > span {
    display: block;
    height: 100%;
    border-radius: 3px;
    box-shadow: 0 0 6px -1px currentColor;
    transition: width 0.6s ease;
}

/* ========== 种族棋子收藏弹窗样式 ========== */
#${SCRIPT_ID}-panel .race-chess-card {
    width: 320px;
    max-height: 80vh;
    background: #fff;
    border-radius: 16px;
    box-shadow: 0 20px 60px rgba(59, 66, 89, 0.2);
    overflow: hidden;
    position: relative;
    animation: ${SCRIPT_ID}-slideUp 0.4s ease;
    display: flex;
    flex-direction: column;
}
#${SCRIPT_ID}-panel .race-chess-card .popup-close {
    position: absolute;
    top: 12px;
    right: 12px;
    width: 28px;
    height: 28px;
    border: none;
    background: rgba(0, 0, 0, 0.05);
    border-radius: 50%;
    cursor: pointer;
    display: flex;
    align-items: center;
    justify-content: center;
    color: #636E72;
    transition: all 0.2s;
    z-index: 10;
}
#${SCRIPT_ID}-panel .race-chess-card .popup-close:hover {
    background: rgba(0, 0, 0, 0.1);
    color: #e94560;
    transform: rotate(90deg);
}
#${SCRIPT_ID}-panel .race-chess-header {
    padding: 20px 20px 15px;
    background: linear-gradient(135deg, #667eea 0%, #764ba2 100%);
    color: #fff;
}
#${SCRIPT_ID}-panel .race-chess-title {
    display: flex;
    align-items: center;
    gap: 10px;
    font-size: 1.1rem;
    font-weight: 700;
    margin-bottom: 12px;
}
#${SCRIPT_ID}-panel .race-chess-title i {
    font-size: 1.3rem;
}
#${SCRIPT_ID}-panel .race-chess-progress {
    display: flex;
    align-items: center;
    gap: 12px;
}
#${SCRIPT_ID}-panel .race-chess-progress .progress-text {
    font-size: 0.9rem;
    font-weight: 700;
    min-width: 50px;
}
#${SCRIPT_ID}-panel .race-chess-progress .progress-bar {
    flex: 1;
    height: 6px;
    background: rgba(255, 255, 255, 0.3);
    border-radius: 3px;
    overflow: hidden;
}
#${SCRIPT_ID}-panel .race-chess-progress .progress-fill {
    height: 100%;
    background: linear-gradient(90deg, #ffeaa7, #fdcb6e);
    border-radius: 3px;
    transition: width 0.5s ease;
}
#${SCRIPT_ID}-panel .race-chess-list {
    flex: 1;
    overflow-y: auto;
    padding: 10px 0;
    max-height: 400px;
}
#${SCRIPT_ID}-panel .race-chess-list::-webkit-scrollbar {
    width: 4px;
}
#${SCRIPT_ID}-panel .race-chess-list::-webkit-scrollbar-thumb {
    background: #ddd;
    border-radius: 2px;
}
#${SCRIPT_ID}-panel .race-item {
    display: flex;
    align-items: center;
    padding: 10px 16px;
    gap: 10px;
    transition: background 0.2s;
    border-bottom: 1px solid #f5f5f5;
}
#${SCRIPT_ID}-panel .race-item:last-child {
    border-bottom: none;
}
#${SCRIPT_ID}-panel .race-item:hover {
    background: #f8f9fa;
}
#${SCRIPT_ID}-panel .race-item.collected {
    background: linear-gradient(90deg, rgba(39, 174, 96, 0.05) 0%, transparent 100%);
}
#${SCRIPT_ID}-panel .race-item.not-collected {
    opacity: 0.6;
}
#${SCRIPT_ID}-panel .race-rank {
    font-size: 0.7rem;
    font-weight: 700;
    color: #999;
    min-width: 24px;
    font-family: var(--font-tech);
}
#${SCRIPT_ID}-panel .race-icon {
    width: 32px;
    height: 32px;
    border-radius: 8px;
    display: flex;
    align-items: center;
    justify-content: center;
    font-size: 1.2rem;
    flex-shrink: 0;
}
#${SCRIPT_ID}-panel .race-item.collected .race-icon {
    background: linear-gradient(135deg, #667eea 0%, #764ba2 100%);
    color: #fff;
    box-shadow: 0 2px 8px rgba(102, 126, 234, 0.3);
}
#${SCRIPT_ID}-panel .race-item.not-collected .race-icon {
    background: #f0f0f0;
    color: #999;
}
#${SCRIPT_ID}-panel .race-info {
    flex: 1;
    min-width: 0;
}
#${SCRIPT_ID}-panel .race-name {
    font-size: 0.85rem;
    font-weight: 700;
    color: #2D3436;
}
#${SCRIPT_ID}-panel .race-item.not-collected .race-name {
    color: #999;
}
#${SCRIPT_ID}-panel .race-status {
    display: flex;
    align-items: center;
    gap: 4px;
    font-size: 0.7rem;
    font-weight: 600;
    flex-shrink: 0;
}
#${SCRIPT_ID}-panel .race-item.collected .race-status {
    color: #27ae60;
}
#${SCRIPT_ID}-panel .race-item.collected .race-status i {
    font-size: 1rem;
}
#${SCRIPT_ID}-panel .race-item.not-collected .race-status {
    color: #bbb;
}
#${SCRIPT_ID}-panel .race-item.not-collected .race-status i {
    font-size: 0.9rem;
}
#${SCRIPT_ID}-panel .race-chess-footer {
    padding: 12px 16px;
    background: #f8f9fa;
    border-top: 1px solid #eee;
}
#${SCRIPT_ID}-panel .footer-hint {
    display: flex;
    align-items: center;
    gap: 8px;
    font-size: 0.7rem;
    color: #666;
}
#${SCRIPT_ID}-panel .footer-hint i {
    color: #667eea;
    font-size: 0.9rem;
}
    </style>
    <style>
/* ========== 技能树样式 ========== */
#${SCRIPT_ID}-panel .skill-container {
    padding: 10px;
    height: 100%;
    display: flex;
    flex-direction: column;
    gap: 15px;
}

#${SCRIPT_ID}-panel .skill-header {
    display: flex;
    justify-content: space-between;
    align-items: center;
    padding: 10px 15px;
    background: rgba(255, 255, 255, 0.5);
    border-radius: 12px;
    border: 1px solid rgba(255, 255, 255, 0.6);
}

/* 完整技能树标题栏 - SP在右上角 */
#${SCRIPT_ID}-panel .skill-tree-header {
    display: flex;
    justify-content: space-between;
    align-items: center;
    padding: 8px 15px;
    margin-top: 15px;
    background: rgba(255, 255, 255, 0.4);
    border-radius: 12px 12px 0 0;
    border: 1px solid rgba(255, 255, 255, 0.5);
    border-bottom: none;
}

#${SCRIPT_ID}-panel .skill-tree-header-controls {
    display: flex;
    align-items: center;
    gap: 10px;
}

#${SCRIPT_ID}-panel .skill-mode-switch,
#${SCRIPT_ID}-panel .combat-value-mode-switch {
    display: inline-flex;
    align-items: center;
    padding: 2px;
    border-radius: 999px;
    background: rgba(52, 73, 94, 0.08);
    border: 1px solid rgba(52, 73, 94, 0.12);
}

#${SCRIPT_ID}-panel .skill-mode-btn,
#${SCRIPT_ID}-panel .combat-value-mode-btn {
    border: none;
    background: transparent;
    color: #636e72;
    font-size: 0.68rem;
    font-weight: 700;
    line-height: 1;
    padding: 6px 10px;
    border-radius: 999px;
    cursor: pointer;
    transition: background 0.18s ease, color 0.18s ease, transform 0.18s ease;
}

#${SCRIPT_ID}-panel .skill-mode-btn:hover,
#${SCRIPT_ID}-panel .combat-value-mode-btn:hover {
    color: #2d3436;
    background: rgba(255, 255, 255, 0.58);
}

#${SCRIPT_ID}-panel .skill-mode-btn.active,
#${SCRIPT_ID}-panel .combat-value-mode-btn.active {
    background: rgba(255, 255, 255, 0.88);
    color: #0984e3;
    box-shadow: 0 1px 4px rgba(0, 0, 0, 0.08);
}

#${SCRIPT_ID}-panel .combo-custom-btn {
    border: 1px solid rgba(52, 73, 94, 0.12);
    background: rgba(52, 73, 94, 0.08);
    color: #636e72;
    font-size: 0.68rem;
    font-weight: 700;
    line-height: 1;
    padding: 7px 10px;
    border-radius: 999px;
    cursor: pointer;
    transition: background 0.18s ease, color 0.18s ease, border-color 0.18s ease;
}

#${SCRIPT_ID}-panel .combo-custom-btn:hover {
    background: rgba(52, 73, 94, 0.15);
    color: #2d3436;
}

#${SCRIPT_ID}-panel .combo-custom-btn.is-custom {
    background: rgba(241, 196, 15, 0.14);
    border-color: rgba(212, 169, 84, 0.32);
    color: #8a6d1f;
}

#${SCRIPT_ID}-panel .sp-display {
    display: flex;
    align-items: center;
    gap: 8px;
    font-weight: 700;
    color: #2D3436;
}

/* 技能树底部按钮区域 */
#${SCRIPT_ID}-panel .skill-tree-footer {
    padding: 12px 10px !important;
    background: rgba(255, 255, 255, 0.2);
    border-radius: 0 0 12px 12px;
    border: 1px solid rgba(255, 255, 255, 0.5);
    border-top: none;
    display: flex !important;
    flex-direction: row !important;
    justify-content: center !important;
    align-items: center !important;
    gap: 8px !important;
    flex-wrap: wrap !important;
}
#${SCRIPT_ID}-panel .skill-preset-import-btn,
#${SCRIPT_ID}-panel .skill-preset-export-btn {
    padding: 7px 12px;
    border: 1px dashed rgba(45, 106, 79, 0.4);
    background: rgba(45, 106, 79, 0.05);
    color: #2d6a4f;
    border-radius: 8px;
    cursor: pointer;
    font-size: 0.7rem;
    font-weight: 500;
    display: inline-flex;
    align-items: center;
    gap: 4px;
    white-space: nowrap;
}
#${SCRIPT_ID}-panel .skill-preset-import-btn:hover,
#${SCRIPT_ID}-panel .skill-preset-export-btn:hover {
    background: rgba(45, 106, 79, 0.1);
    border-color: rgba(45, 106, 79, 0.6);
}

#${SCRIPT_ID}-panel .skill-tree-footer button {
    flex: 0 0 auto !important;
    width: auto !important;
    max-width: none !important;
}

#${SCRIPT_ID}-panel .sp-reset-new {
    padding: 7px 12px;
    border: 1px dashed rgba(108, 92, 231, 0.4);
    background: rgba(108, 92, 231, 0.05);
    color: #6c5ce7;
    border-radius: 8px;
    cursor: pointer;
    font-size: 0.7rem;
    font-weight: 500;
    display: inline-flex;
    align-items: center;
    gap: 4px;
    white-space: nowrap;
}

#${SCRIPT_ID}-panel .sp-reset-new:hover {
    background: rgba(108, 92, 231, 0.1);
    border-color: rgba(108, 92, 231, 0.6);
}

#${SCRIPT_ID}-panel .sp-reset-new:active {
    background: rgba(108, 92, 231, 0.15);
}

#${SCRIPT_ID}-panel .skill-regen-btn {
    padding: 7px 12px;
    border: 1px dashed rgba(45, 106, 79, 0.4);
    background: rgba(45, 106, 79, 0.05);
    color: #2d6a4f;
    border-radius: 8px;
    cursor: pointer;
    font-size: 0.7rem;
    font-weight: 500;
    display: inline-flex;
    align-items: center;
    gap: 4px;
    white-space: nowrap;
}
#${SCRIPT_ID}-panel .skill-regen-btn:hover {
    background: rgba(45, 106, 79, 0.1);
    border-color: rgba(45, 106, 79, 0.6);
}
#${SCRIPT_ID}-panel .skill-regen-btn:active {
    background: rgba(45, 106, 79, 0.15);
}

/* ========== 技能树重新生成弹窗 ========== */
#${SCRIPT_ID}-panel .skill-regen-overlay {
    position: fixed;
    top: 0; left: 0; right: 0; bottom: 0;
    background: rgba(0,0,0,0.5);
    z-index: 999999;
    display: flex;
    align-items: center;
    justify-content: center;
    animation: fadeIn 0.2s ease;
}
@keyframes fadeIn { from { opacity: 0; } to { opacity: 1; } }

#${SCRIPT_ID}-panel .skill-regen-modal {
    background: #fdfbf7;
    border-radius: 16px;
    width: 420px;
    max-width: 90vw;
    max-height: 85vh;
    overflow-y: auto;
    box-shadow: 0 20px 60px rgba(0,0,0,0.3);
    border: 1px solid rgba(212,202,186,0.4);
}
#${SCRIPT_ID}-panel .skill-regen-header {
    display: flex;
    justify-content: space-between;
    align-items: center;
    padding: 18px 20px;
    border-bottom: 1px solid rgba(0,0,0,0.06);
    font-weight: 700;
    font-size: 0.95rem;
    color: #2d3436;
}
#${SCRIPT_ID}-panel .skill-regen-header i {
    color: #2d6a4f;
    margin-right: 6px;
}
#${SCRIPT_ID}-panel .skill-regen-close {
    background: none;
    border: none;
    font-size: 1.2rem;
    cursor: pointer;
    color: #636e72;
    padding: 4px;
    border-radius: 6px;
}
#${SCRIPT_ID}-panel .skill-regen-close:hover {
    background: rgba(0,0,0,0.06);
    color: #2d3436;
}
#${SCRIPT_ID}-panel .skill-regen-body {
    padding: 16px 20px;
    display: flex;
    flex-direction: column;
    gap: 14px;
}
#${SCRIPT_ID}-panel .skill-regen-warning {
    background: rgba(45,106,79,0.08);
    border: 1px solid rgba(45,106,79,0.2);
    color: #2d6a4f;
    padding: 10px 14px;
    border-radius: 8px;
    font-size: 0.8rem;
    display: flex;
    align-items: center;
    gap: 8px;
}
#${SCRIPT_ID}-panel .skill-regen-field label {
    display: block;
    font-size: 0.8rem;
    color: #636e72;
    font-weight: 600;
    margin-bottom: 6px;
}
#${SCRIPT_ID}-panel .skill-regen-field input,
#${SCRIPT_ID}-panel .skill-regen-field textarea {
    width: 100%;
    padding: 10px 14px;
    border: 1.5px solid #e0e0e0;
    border-radius: 8px;
    font-size: 0.85rem;
    color: #2d3436;
    background: rgba(255,255,255,0.8);
    font-family: inherit;
    outline: none;
    transition: border-color 0.2s;
    box-sizing: border-box;
}
#${SCRIPT_ID}-panel .skill-regen-field input:focus,
#${SCRIPT_ID}-panel .skill-regen-field textarea:focus {
    border-color: #2d6a4f;
    box-shadow: 0 0 0 3px rgba(45,106,79,0.1);
}
#${SCRIPT_ID}-panel .skill-regen-field textarea {
    resize: vertical;
    min-height: 50px;
}
#${SCRIPT_ID}-panel .regen-style-tags {
    display: flex;
    gap: 6px;
    flex-wrap: wrap;
}
#${SCRIPT_ID}-panel .regen-tag {
    padding: 5px 12px;
    border-radius: 6px;
    font-size: 0.8rem;
    cursor: pointer;
    background: #f5f6fa;
    color: #666;
    transition: all 0.2s;
    user-select: none;
}
#${SCRIPT_ID}-panel .regen-tag:hover {
    background: #e8e9ed;
}
#${SCRIPT_ID}-panel .regen-tag.active {
    background: #2d6a4f;
    color: white;
}
#${SCRIPT_ID}-panel .regen-mode-card {
    margin-top: -2px;
    padding: 10px 12px;
    background: rgba(45, 106, 79, 0.04);
    border: 1px solid rgba(45, 106, 79, 0.12);
    border-radius: 8px;
}
#${SCRIPT_ID}-panel .regen-mode-switch {
    display: flex;
    align-items: center;
    gap: 8px;
    user-select: none;
    cursor: pointer;
    width: fit-content;
}
#${SCRIPT_ID}-panel .regen-mode-track {
    position: relative;
    display: inline-block;
    width: 36px;
    height: 20px;
}
#${SCRIPT_ID}-panel .regen-mode-track input {
    position: absolute;
    opacity: 0;
    width: 0;
    height: 0;
}
#${SCRIPT_ID}-panel .regen-mode-slider {
    position: absolute;
    inset: 0;
    background: #ccc;
    border-radius: 999px;
    transition: background 0.25s ease;
}
#${SCRIPT_ID}-panel .regen-mode-slider::before {
    content: '';
    position: absolute;
    width: 16px;
    height: 16px;
    top: 2px;
    left: 2px;
    border-radius: 50%;
    background: #fff;
    box-shadow: 0 1px 3px rgba(0, 0, 0, 0.2);
    transition: transform 0.25s ease;
}
#${SCRIPT_ID}-panel .regen-mode-track input:checked + .regen-mode-slider {
    background: #e67e22;
}
#${SCRIPT_ID}-panel .regen-mode-track input:checked + .regen-mode-slider::before {
    transform: translateX(16px);
}
#${SCRIPT_ID}-panel .regen-mode-track input:disabled + .regen-mode-slider {
    opacity: 0.6;
    cursor: not-allowed;
}
#${SCRIPT_ID}-panel .regen-mode-name {
    font-size: 0.8rem;
    font-weight: 600;
    color: #2d3436;
}
#${SCRIPT_ID}-panel .regen-mode-hint {
    margin-top: 6px;
    font-size: 0.75rem;
    line-height: 1.45;
}
#${SCRIPT_ID}-panel .regen-mode-hint.standard {
    color: #636e72;
}
#${SCRIPT_ID}-panel .regen-mode-hint.break-limit {
    color: #e67e22;
}
#${SCRIPT_ID}-panel .skill-regen-footer {
    padding: 14px 20px;
    border-top: 1px solid rgba(0,0,0,0.06);
    display: flex;
    align-items: center;
    justify-content: flex-end;
    gap: 12px;
    flex-wrap: wrap;
}
#${SCRIPT_ID}-panel .skill-regen-submit {
    background: linear-gradient(135deg, #2d6a4f 0%, #40916c 100%);
    color: white;
    border: none;
    padding: 10px 24px;
    border-radius: 10px;
    cursor: pointer;
    font-size: 0.85rem;
    font-weight: 600;
    display: flex;
    align-items: center;
    gap: 6px;
    transition: all 0.2s;
    box-shadow: 0 4px 15px rgba(45,106,79,0.3);
}
#${SCRIPT_ID}-panel .skill-regen-submit:hover {
    box-shadow: 0 6px 20px rgba(45,106,79,0.4);
    transform: translateY(-1px);
}
#${SCRIPT_ID}-panel .skill-regen-submit:disabled {
    opacity: 0.6;
    cursor: not-allowed;
    transform: none;
}
#${SCRIPT_ID}-panel .skill-regen-timer {
    font-size: 0.8rem;
    color: #636e72;
    display: flex;
    align-items: center;
    gap: 6px;
}
#${SCRIPT_ID}-panel .regen-spin {
    animation: regenSpin 1s linear infinite;
}
@keyframes regenSpin { from { transform: rotate(0deg); } to { transform: rotate(360deg); } }
#${SCRIPT_ID}-panel .skill-regen-error {
    font-size: 0.8rem;
    color: #c0392b;
    flex: 1;
}

/* ========== 技能树预览弹窗 ========== */
#${SCRIPT_ID}-panel .skill-preview-overlay {
    position: fixed;
    top: 0; left: 0; right: 0; bottom: 0;
    background: rgba(0,0,0,0.55);
    z-index: 1000000;
    display: flex;
    align-items: center;
    justify-content: center;
    animation: fadeIn 0.2s ease;
}
#${SCRIPT_ID}-panel .skill-preview-modal {
    background: #fdfbf7;
    border-radius: 16px;
    width: 460px;
    max-width: 92vw;
    max-height: 88vh;
    overflow-y: auto;
    box-shadow: 0 20px 60px rgba(0,0,0,0.35);
    border: 1px solid rgba(212,202,186,0.4);
    display: flex;
    flex-direction: column;
}
#${SCRIPT_ID}-panel .skill-preview-header {
    display: flex;
    justify-content: space-between;
    align-items: center;
    padding: 16px 20px;
    border-bottom: 1px solid rgba(0,0,0,0.06);
    font-weight: 700;
    font-size: 0.95rem;
    color: #2d6a4f;
    flex-shrink: 0;
}
#${SCRIPT_ID}-panel .skill-preview-header i {
    color: #2d6a4f;
    margin-right: 6px;
}
#${SCRIPT_ID}-panel .skill-preview-close {
    background: none;
    border: none;
    font-size: 1.2rem;
    cursor: pointer;
    color: #636e72;
    padding: 4px;
    border-radius: 6px;
}
#${SCRIPT_ID}-panel .skill-preview-close:hover {
    background: rgba(0,0,0,0.06);
    color: #2d3436;
}
#${SCRIPT_ID}-panel .skill-preview-info {
    padding: 12px 20px;
    background: rgba(45,106,79,0.06);
    border-bottom: 1px solid rgba(0,0,0,0.04);
    font-size: 0.8rem;
    color: #636e72;
    display: flex;
    align-items: center;
    gap: 8px;
    flex-shrink: 0;
}
#${SCRIPT_ID}-panel .skill-preview-info i {
    color: #2d6a4f;
    font-size: 1rem;
}
#${SCRIPT_ID}-panel .skill-preview-body {
    padding: 10px;
    overflow-y: auto;
    flex: 1;
}
#${SCRIPT_ID}-panel .skill-preview-body .skill-tree-layout {
    border: none;
    background: transparent;
    padding: 15px 5px 40px;
}
#${SCRIPT_ID}-panel .skill-preview-body .skill-node {
    cursor: default;
}
#${SCRIPT_ID}-panel .skill-preview-body .skill-node:hover {
    transform: translateY(-2px);
    box-shadow: 0 4px 8px rgba(9, 132, 227, 0.15);
}
#${SCRIPT_ID}-panel .skill-preview-body .skill-node .skill-tooltip {
    white-space: normal;
    max-width: 200px;
    text-align: left;
    line-height: 1.4;
}
#${SCRIPT_ID}-panel .skill-preview-footer {
    padding: 14px 20px;
    border-top: 1px solid rgba(0,0,0,0.06);
    display: flex;
    align-items: center;
    justify-content: flex-end;
    gap: 10px;
    flex-shrink: 0;
}
#${SCRIPT_ID}-panel .skill-preview-cancel {
    background: #f5f6fa;
    color: #636e72;
    border: 1px solid #e0e0e0;
    padding: 9px 20px;
    border-radius: 10px;
    cursor: pointer;
    font-size: 0.85rem;
    font-weight: 600;
    transition: all 0.2s;
}
#${SCRIPT_ID}-panel .skill-preview-cancel:hover {
    background: #e8e9ed;
    color: #2d3436;
}
#${SCRIPT_ID}-panel .skill-preview-confirm {
    background: linear-gradient(135deg, #2d6a4f 0%, #40916c 100%);
    color: white;
    border: none;
    padding: 9px 24px;
    border-radius: 10px;
    cursor: pointer;
    font-size: 0.85rem;
    font-weight: 600;
    display: flex;
    align-items: center;
    gap: 6px;
    transition: all 0.2s;
    box-shadow: 0 4px 15px rgba(45,106,79,0.3);
}
#${SCRIPT_ID}-panel .skill-preview-confirm:hover {
    box-shadow: 0 6px 20px rgba(45,106,79,0.4);
    transform: translateY(-1px);
}
#${SCRIPT_ID}-panel .skill-preview-regen {
    background: rgba(45,106,79,0.08);
    color: #2d6a4f;
    border: 1px solid rgba(45,106,79,0.3);
    padding: 9px 16px;
    border-radius: 10px;
    cursor: pointer;
    font-size: 0.85rem;
    font-weight: 600;
    display: flex;
    align-items: center;
    gap: 6px;
    transition: all 0.2s;
    margin-right: auto;
}
#${SCRIPT_ID}-panel .skill-preview-regen:hover {
    background: rgba(45,106,79,0.15);
    border-color: rgba(45,106,79,0.5);
}

/* ========== 任务栏样式 ========== */
#${SCRIPT_ID}-panel .quest-container {
    padding: 5px 0;
}
#${SCRIPT_ID}-panel .quest-filter-row {
    display: flex;
    gap: 12px;
    padding-bottom: 10px;
    border-bottom: 1px solid rgba(0,0,0,0.05);
    margin-bottom: 10px;
}
#${SCRIPT_ID}-panel .quest-filter {
    font-size: 0.8rem;
    color: var(--text-sub);
    font-weight: 600;
    cursor: pointer;
    transition: color 0.2s;
    position: relative;
}
#${SCRIPT_ID}-panel .quest-filter.active {
    color: var(--accent);
}
#${SCRIPT_ID}-panel .quest-filter.active::after {
    content: '';
    position: absolute;
    bottom: -10px;
    left: 0;
    right: 0;
    height: 2px;
    background: var(--accent);
    border-radius: 1px;
}
#${SCRIPT_ID}-panel .quest-list {
    display: flex;
    flex-direction: column;
    gap: 8px;
}
#${SCRIPT_ID}-panel .quest-card {
    background: #fff;
    border-radius: 12px;
    padding: 12px 14px;
    box-shadow: 0 2px 8px rgba(0,0,0,0.03);
    border: 1px solid rgba(0,0,0,0.04);
    border-left: 3px solid var(--accent);
    transition: transform 0.2s, box-shadow 0.2s;
}
#${SCRIPT_ID}-panel .quest-card:active {
    transform: scale(0.98);
}
#${SCRIPT_ID}-panel .quest-card.done {
    border-left-color: #00b894;
    opacity: 0.75;
}
#${SCRIPT_ID}-panel .quest-card.fail {
    border-left-color: var(--danger);
    opacity: 0.6;
}
#${SCRIPT_ID}-panel .quest-card-header {
    display: flex;
    align-items: center;
    gap: 8px;
    margin-bottom: 6px;
}
#${SCRIPT_ID}-panel .quest-status-icon {
    font-size: 1rem;
    color: var(--accent);
}
#${SCRIPT_ID}-panel .quest-card.done .quest-status-icon {
    color: #00b894;
}
#${SCRIPT_ID}-panel .quest-card.fail .quest-status-icon {
    color: var(--danger);
}
#${SCRIPT_ID}-panel .quest-name {
    flex: 1;
    font-size: 0.85rem;
    font-weight: 700;
    color: var(--text-main);
}
#${SCRIPT_ID}-panel .quest-status-tag {
    font-size: 0.55rem;
    font-weight: 600;
    padding: 2px 8px;
    border-radius: 10px;
    background: rgba(108, 92, 231, 0.1);
    color: var(--accent);
}
#${SCRIPT_ID}-panel .quest-card.done .quest-status-tag {
    background: rgba(0, 184, 148, 0.1);
    color: #00b894;
}
#${SCRIPT_ID}-panel .quest-card.fail .quest-status-tag {
    background: rgba(233, 69, 96, 0.1);
    color: var(--danger);
}
#${SCRIPT_ID}-panel .quest-desc {
    font-size: 0.72rem;
    color: var(--text-sub);
    line-height: 1.5;
    margin-bottom: 6px;
}
#${SCRIPT_ID}-panel .quest-objective {
    font-size: 0.7rem;
    color: var(--text-main);
    font-weight: 600;
    display: flex;
    align-items: center;
    gap: 4px;
    margin-bottom: 4px;
    padding: 4px 8px;
    background: rgba(108, 92, 231, 0.05);
    border-radius: 6px;
}
#${SCRIPT_ID}-panel .quest-objective i {
    color: var(--accent);
    font-size: 0.8rem;
}
#${SCRIPT_ID}-panel .quest-reward {
    font-size: 0.65rem;
    color: var(--gold);
    font-weight: 600;
    display: flex;
    align-items: center;
    gap: 4px;
    margin-top: 4px;
}
#${SCRIPT_ID}-panel .quest-reward i {
    font-size: 0.75rem;
}
#${SCRIPT_ID}-panel .quest-empty {
    text-align: center;
    padding: 30px 15px;
    color: var(--text-sub);
    font-size: 0.8rem;
    display: flex;
    flex-direction: column;
    align-items: center;
    gap: 8px;
}
#${SCRIPT_ID}-panel .quest-empty i {
    font-size: 2rem;
    opacity: 0.3;
}

/* ========== 难度调控样式 ========== */
#${SCRIPT_ID}-panel .diff-container {
    margin-top: 15px;
    background: #fff;
    border-radius: 14px;
    padding: 14px;
    box-shadow: 0 2px 8px rgba(0,0,0,0.06);
}
#${SCRIPT_ID}-panel .diff-header {
    font-size: 0.85rem;
    font-weight: 700;
    color: var(--text-main);
    margin-bottom: 10px;
    display: flex;
    align-items: center;
    gap: 6px;
}
#${SCRIPT_ID}-panel .diff-header i { color: var(--accent); }
#${SCRIPT_ID}-panel .diff-presets {
    display: flex;
    gap: 8px;
    margin-bottom: 12px;
    flex-wrap: wrap;
}
#${SCRIPT_ID}-panel .diff-btn {
    flex: 1;
    min-width: 52px;
    padding: 8px 4px;
    border-radius: 12px;
    border: 2px solid #e0e0e0;
    background: #fff;
    font-size: 0.7rem;
    font-weight: 700;
    cursor: pointer;
    transition: all 0.25s;
    color: var(--text-sub);
    display: flex;
    flex-direction: column;
    align-items: center;
    gap: 4px;
    text-align: center;
}
#${SCRIPT_ID}-panel .diff-btn i { font-size: 1.1rem; }
#${SCRIPT_ID}-panel .diff-btn .diff-btn-meta {
    font-size: 0.58rem;
    font-weight: 700;
    line-height: 1.2;
    opacity: 0.82;
}
#${SCRIPT_ID}-panel .diff-btn:hover:not(.active) { border-color: var(--btn-color); color: var(--btn-color); }
#${SCRIPT_ID}-panel .diff-btn.active {
    background: var(--btn-color);
    color: #fff;
    border-color: var(--btn-color);
    box-shadow: 0 2px 8px rgba(0,0,0,0.15);
    transform: scale(1.05);
}
#${SCRIPT_ID}-panel .diff-btn.locked {
    color: #95a5a6;
    border-color: #dfe6e9;
    background: #f8f9fa;
    cursor: not-allowed;
    opacity: 0.88;
}
#${SCRIPT_ID}-panel .diff-btn.locked i {
    color: #b2bec3;
}
#${SCRIPT_ID}-panel .diff-btn.locked:hover:not(.active) {
    border-color: #dfe6e9;
    color: #95a5a6;
    transform: none;
}
#${SCRIPT_ID}-panel .diff-btn.locked.active {
    border-color: var(--btn-color);
    color: #fff;
    opacity: 1;
}
#${SCRIPT_ID}-panel .diff-preview-title {
    font-size: 0.78rem;
    font-weight: 700;
    margin-bottom: 6px;
    display: flex;
    align-items: center;
    gap: 4px;
}
#${SCRIPT_ID}-panel .diff-preview-grid { display: flex; flex-direction: column; gap: 2px; }
#${SCRIPT_ID}-panel .diff-preview-row {
    display: flex;
    justify-content: space-between;
    padding: 3px 6px;
    font-size: 0.68rem;
    border-radius: 6px;
    background: rgba(0,0,0,0.02);
}
#${SCRIPT_ID}-panel .diff-preview-tier { font-weight: 600; color: var(--text-main); }
#${SCRIPT_ID}-panel .diff-preview-val { color: var(--text-sub); font-family: var(--font-tech); }

/* 自定义难度编辑器 */
#${SCRIPT_ID}-panel .diff-custom-editor { display: flex; flex-direction: column; gap: 10px; margin-top: 4px; }
#${SCRIPT_ID}-panel .diff-custom-tier {
    background: rgba(0,0,0,0.02);
    border-radius: 10px;
    padding: 8px 10px;
}
#${SCRIPT_ID}-panel .diff-custom-tier-name {
    font-size: 0.72rem;
    font-weight: 700;
    color: var(--text-main);
    margin-bottom: 4px;
}
#${SCRIPT_ID}-panel .diff-custom-slider-row {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 10px;
    margin-top: 3px;
}
#${SCRIPT_ID}-panel .diff-custom-slider-row label {
    font-size: 0.65rem;
    color: var(--text-sub);
    min-width: 86px;
    white-space: nowrap;
}
#${SCRIPT_ID}-panel .diff-slider-val {
    font-family: var(--font-tech);
    font-weight: 700;
    color: var(--accent);
}
#${SCRIPT_ID}-panel .diff-custom-stepper {
    display: inline-flex;
    align-items: center;
    gap: 4px;
    margin-left: auto;
}
#${SCRIPT_ID}-panel .diff-adjust-btn {
    border: 1px solid #d0d7de;
    background: #fff;
    color: var(--text-main);
    border-radius: 7px;
    height: 24px;
    min-width: 24px;
    padding: 0 6px;
    font-size: 0.68rem;
    font-weight: 700;
    line-height: 1;
    cursor: pointer;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    transition: all 0.16s;
}
#${SCRIPT_ID}-panel .diff-adjust-btn:hover {
    border-color: #98a6b3;
    background: #f7f9fb;
}
#${SCRIPT_ID}-panel .diff-adjust-btn:active {
    transform: scale(0.96);
}
#${SCRIPT_ID}-panel .diff-adjust-btn.diff-adjust-quick {
    min-width: 34px;
    font-size: 0.63rem;
    color: #2d3436;
}
#${SCRIPT_ID}-panel .diff-custom-save {
    margin-top: 4px;
    padding: 8px 0;
    border: none;
    border-radius: 10px;
    background: #636e72;
    color: #fff;
    font-size: 0.75rem;
    font-weight: 700;
    cursor: pointer;
    transition: all 0.2s;
    display: flex;
    align-items: center;
    justify-content: center;
    gap: 4px;
}
#${SCRIPT_ID}-panel .diff-custom-save:hover { background: #2d3436; }

#${SCRIPT_ID}-panel .sp-value {
    color: #6c5ce7;
    font-family: var(--font-tech);
    font-size: 1.1rem;
}

#${SCRIPT_ID}-panel .skill-slots-section {
    background: rgba(255, 255, 255, 0.3);
    border-radius: 16px;
    padding: 15px 15px 35px 15px; /* 增加底部padding给觉醒槽名称留空间 */
}

#${SCRIPT_ID}-panel .skill-slots-toolbar {
    display: flex;
    justify-content: flex-end;
    margin-bottom: 10px;
}

#${SCRIPT_ID}-panel .skill-slots-toolbar-right {
    display: flex;
    align-items: center;
    gap: 8px;
}

#${SCRIPT_ID}-panel .combo-advanced-header {
    display: none;
    margin-top: 20px;
    margin-bottom: 8px;
}

#${SCRIPT_ID}-panel .section-title {
    font-size: 0.9rem;
    font-weight: 700;
    color: #636e72;
    margin-bottom: 10px;
    display: flex;
    align-items: center;
    gap: 5px;
}

#${SCRIPT_ID}-panel .slots-grid {
    display: flex;
    justify-content: center;
    gap: 12px;
    row-gap: 35px; /* 行间距，给名称留出空间 */
    flex-wrap: wrap;
    padding-bottom: 28px; /* 给名称留出更多空间 */
}

/* 技能槽包装容器 */
#${SCRIPT_ID}-panel .skill-slot-wrapper {
    position: relative;
    display: flex;
    flex-direction: column;
    align-items: center;
}

#${SCRIPT_ID}-panel .skill-slot {
    width: 48px;
    height: 48px;
    background: #f1f2f6;
    border: 2px solid #dfe6e9;
    border-radius: 10px;
    display: flex;
    align-items: center;
    justify-content: center;
    cursor: pointer;
    transition: all 0.2s;
    position: relative;
    box-shadow: inset 0 2px 4px rgba(0,0,0,0.05);
}

#${SCRIPT_ID}-panel .skill-slot:hover {
    border-color: #74b9ff;
    transform: translateY(-2px);
    box-shadow: 0 4px 8px rgba(0,0,0,0.1);
}

#${SCRIPT_ID}-panel .skill-slot.awakening {
    border-color: #fab1a0;
    background: #fff0eb;
    width: 56px;
    height: 56px;
    clip-path: polygon(50% 0%, 100% 25%, 100% 75%, 50% 100%, 0% 75%, 0% 25%);
}

/* 觉醒槽左右装饰条 */
#${SCRIPT_ID}-panel .skill-slot.awakening::before,
#${SCRIPT_ID}-panel .skill-slot.awakening::after {
    content: '';
    position: absolute;
    top: 8px;
    bottom: 8px;
    width: 3px;
    background: #e17055;
    border-radius: 2px;
}

#${SCRIPT_ID}-panel .skill-slot.awakening::before {
    left: -6px;
}

#${SCRIPT_ID}-panel .skill-slot.awakening::after {
    right: -6px;
}

#${SCRIPT_ID}-panel .skill-slot.active {
    background: #fff;
    border-color: #0984e3;
}

#${SCRIPT_ID}-panel .skill-slot.combo-advanced {
    --combo-accent: #7f8b99;
    --combo-accent-dark: #5e6874;
    --combo-fill-top: #ffffff;
    --combo-fill-bottom: #f5f7fa;
    background: linear-gradient(180deg, var(--combo-fill-top) 0%, var(--combo-fill-bottom) 100%);
    border: 2px solid var(--combo-accent);
    width: 52px;
    height: 52px;
    border-radius: 0;
    clip-path: polygon(16% 0, 84% 0, 100% 16%, 100% 84%, 84% 100%, 16% 100%, 0 84%, 0 16%);
    box-shadow: inset 0 1px 0 rgba(255,255,255,0.72), inset 0 -1px 0 rgba(0,0,0,0.04);
}

#${SCRIPT_ID}-panel .skill-slot.combo-advanced.active {
    border-color: var(--combo-accent-dark);
}

#${SCRIPT_ID}-panel .skill-slot.combo-advanced-alpha {
    --combo-accent: #7b9fd6;
    --combo-accent-dark: #355f9f;
}

#${SCRIPT_ID}-panel .skill-slot.combo-advanced-beta {
    --combo-accent: #d18792;
    --combo-accent-dark: #a64956;
}

#${SCRIPT_ID}-panel .skill-slot.combo-advanced-gamma {
    --combo-accent: #7dc89a;
    --combo-accent-dark: #367f53;
}

#${SCRIPT_ID}-panel .skill-slot.combo-advanced-ultimate {
    --combo-accent: #c9b16d;
    --combo-accent-dark: #8a7744;
}

#${SCRIPT_ID}-panel .skill-slot.combo-advanced .skill-level-badge {
    display: none;
}

#${SCRIPT_ID}-panel .skill-slot-wrapper.combo-group > .skill-level-badge {
    position: absolute;
    right: -5px;
    bottom: -5px;
    z-index: 4;
}

#${SCRIPT_ID}-panel .skill-slot.awakening.active {
    border-color: #d63031;
    background: #fff;
}

#${SCRIPT_ID}-panel .skill-icon {
    font-size: 1.5rem;
    color: #2d3436;
}

#${SCRIPT_ID}-panel .skill-level-badge {
    position: absolute;
    bottom: -5px;
    right: -5px;
    background: #2d3436;
    color: #fff;
    font-size: 0.6rem;
    padding: 1px 4px;
    border-radius: 4px;
    font-weight: 700;
}

/* 冷却进度遮罩 - 从下往上覆盖 */
#${SCRIPT_ID}-panel .skill-cooldown-overlay {
    position: absolute;
    bottom: 0;
    left: 0;
    right: 0;
    background: rgba(180, 180, 180, 0.5);
    z-index: 2;
    clip-path: inherit;
    transition: height 0.3s ease;
    pointer-events: none;
}

/* 技能槽名称 - 简称显示 */
#${SCRIPT_ID}-panel .skill-slot-wrapper .skill-slot-name {
    position: absolute;
    top: 100%;
    margin-top: 3px;
    left: 50%;
    transform: translateX(-50%);
    font-size: 0.6rem;
    color: #636e72;
    white-space: nowrap;
    font-weight: 600;
    max-width: 70px;
    overflow: hidden;
    text-overflow: ellipsis;
    text-align: center;
}

#${SCRIPT_ID}-panel .skill-slot-wrapper.combo-group.combo-group-alpha .skill-slot-name {
    color: #355f9f;
    font-weight: 700;
}

#${SCRIPT_ID}-panel .skill-slot-wrapper.combo-group.combo-group-beta .skill-slot-name {
    color: #a64956;
    font-weight: 700;
}

#${SCRIPT_ID}-panel .skill-slot-wrapper.combo-group.combo-group-gamma .skill-slot-name {
    color: #367f53;
    font-weight: 700;
}

#${SCRIPT_ID}-panel .skill-slot-wrapper.combo-group.combo-group-ultimate .skill-slot-name {
    color: #8a7744;
    font-weight: 700;
}

#${SCRIPT_ID}-panel .combo-group-trigger {
    border: none;
    border-radius: 0;
    background: transparent;
    color: #5e6874;
    font-family: var(--font-tech);
    font-size: 0.8rem;
    font-weight: 700;
    letter-spacing: 0.04em;
    line-height: 1;
    min-width: auto;
    height: auto;
    padding: 0 0 0 2px;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    white-space: nowrap;
    cursor: pointer;
    box-shadow: none;
    transition: color 0.16s ease, opacity 0.16s ease;
    opacity: 0.72;
}

#${SCRIPT_ID}-panel .combo-advanced-grid .combo-group-trigger {
    align-self: center;
    margin-right: 4px;
}

#${SCRIPT_ID}-panel .combo-group-trigger:hover {
    color: #2d3436;
    opacity: 1;
}

#${SCRIPT_ID}-panel .combo-group-trigger:active {
    opacity: 0.62;
}

#${SCRIPT_ID}-panel .combo-group-trigger-badge {
    min-width: auto;
    height: auto;
    padding: 0;
    border-radius: 0;
    background: transparent;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    font-family: var(--font-roman-display);
    font-size: 1.12rem;
    font-weight: 400;
    letter-spacing: 0.03em;
    line-height: 0.9;
}

#${SCRIPT_ID}-panel .combo-group-trigger.is-ultimate .combo-group-trigger-badge {
    font-family: var(--font-tech);
    font-size: 0.88rem;
    font-weight: 700;
    letter-spacing: 0.04em;
}

/* 技能槽悬浮提示 - 统一样式 */
#${SCRIPT_ID}-panel .skill-slot-wrapper .skill-tooltip {
    position: absolute;
    bottom: 100%;
    margin-bottom: 8px;
    left: 50%;
    transform: translateX(-50%) translateY(5px);
    background: rgba(45, 52, 54, 0.98);
    color: #fff;
    padding: 6px 10px;
    border-radius: 6px;
    font-size: 0.75rem;
    width: max-content;
    max-width: 150px;
    z-index: 100;
    pointer-events: none;
    opacity: 0;
    transition: opacity 0.2s, transform 0.2s;
    box-shadow: 0 4px 15px rgba(0,0,0,0.2);
    text-align: center;
    visibility: hidden;
    white-space: nowrap;
}

#${SCRIPT_ID}-panel .skill-slot-wrapper:hover .skill-tooltip {
    opacity: 1;
    visibility: visible;
    transform: translateX(-50%) translateY(0);
}

#${SCRIPT_ID}-panel .skill-slot-wrapper .skill-tooltip::after {
    content: '';
    position: absolute;
    top: 100%;
    left: 50%;
    transform: translateX(-50%);
    border-width: 5px;
    border-style: solid;
    border-color: rgba(45, 52, 54, 0.98) transparent transparent transparent;
}

/* ========== 技能树可视化重构 ========== */
#${SCRIPT_ID}-panel .skill-tree-layout {
    display: flex;
    flex-direction: column;
    align-items: center;
    padding: 20px 10px 50px;
    gap: 8px; /* 增加行间距 */
    background: rgba(255, 255, 255, 0.3);
    border-radius: 0 0 16px 16px;
    border: 1px solid rgba(255, 255, 255, 0.5);
    border-top: none;
}

#${SCRIPT_ID}-panel .tree-row-wrapper {
    display: flex;
    flex-direction: column;
    align-items: center;
    position: relative;
    width: 100%;
}

#${SCRIPT_ID}-panel .tier-row {
    display: flex;
    justify-content: center;
    align-items: flex-start;
    gap: 20px; /* 节点间距 */
    padding: 10px 15px 30px; /* 底部留出名称空间 */
    background: rgba(255, 255, 255, 0.4);
    border-radius: 30px;
    border: 1px solid rgba(255, 255, 255, 0.2);
    box-shadow: 0 4px 6px rgba(0,0,0,0.02);
    backdrop-filter: blur(2px);
    z-index: 2;
    flex-wrap: wrap; /* 允许换行 */
    min-height: 90px; /* 确保最小高度 */
}

#${SCRIPT_ID}-panel .tier-label {
    font-size: 0.65rem;
    font-weight: 800;
    color: #b2bec3;
    text-transform: uppercase;
    margin-bottom: 4px;
    letter-spacing: 1px;
}

/* 连接线 */
#${SCRIPT_ID}-panel .tier-connector {
    width: 2px;
    height: 30px;
    background: linear-gradient(to bottom, #dcdde1 0%, #b2bec3 100%);
    margin-bottom: 5px; /* 连接到 Label */
    position: relative;
    z-index: 1;
}

#${SCRIPT_ID}-panel .tier-connector::before {
    content: '';
    position: absolute;
    top: -2px;
    left: -3px;
    width: 8px;
    height: 8px;
    background: #dcdde1;
    border-radius: 50%;
}

/* 技能节点基础 */
#${SCRIPT_ID}-panel .skill-node {
    width: 52px;
    height: 52px;
    background: #f1f2f6;
    border: 2px solid #dfe6e9;
    border-radius: 12px;
    display: flex;
    align-items: center;
    justify-content: center;
    cursor: pointer;
    position: relative;
    transition: all 0.2s cubic-bezier(0.34, 1.56, 0.64, 1);
    box-shadow: 0 4px 0 rgba(0,0,0,0.05); /* 3D按压感 */
}

#${SCRIPT_ID}-panel .skill-node:active {
    transform: translateY(4px);
    box-shadow: none;
}

#${SCRIPT_ID}-panel .skill-node:hover {
    border-color: #74b9ff;
    transform: translateY(-4px);
    box-shadow: 0 8px 12px rgba(9, 132, 227, 0.2);
    z-index: 10;
}

/* 节点状态 */
#${SCRIPT_ID}-panel .skill-node.not-learned {
    opacity: 0.6;
    filter: grayscale(100%);
    background: #dfe6e9;
}

#${SCRIPT_ID}-panel .skill-node.learned {
    background: #fff;
    border-color: #0984e3;
}
#${SCRIPT_ID}-panel .skill-node.node-pinned {
    border-color: #e67e22 !important;
    box-shadow: 0 0 0 2px rgba(230, 126, 34, 0.18), 0 6px 14px rgba(230, 126, 34, 0.22);
}

/* 觉醒节点 */
#${SCRIPT_ID}-panel .skill-node.node-awakening {
    width: 60px;
    height: 60px;
    border-radius: 50%;
    border-color: #fab1a0;
    box-shadow: 0 0 15px rgba(250, 177, 160, 0.4);
}

#${SCRIPT_ID}-panel .skill-node.node-awakening.learned {
    border-color: #e17055;
    background: linear-gradient(135deg, #fff 0%, #fff0eb 100%);
}

/* 节点内容 */
#${SCRIPT_ID}-panel .node-icon {
    font-size: 1.5rem;
    color: #636e72;
}

#${SCRIPT_ID}-panel .skill-node.learned .node-icon {
    color: #2d3436;
}

#${SCRIPT_ID}-panel .skill-node.node-awakening .node-icon {
    font-size: 1.8rem;
    color: #d63031;
}

#${SCRIPT_ID}-panel .node-level {
    position: absolute;
    bottom: -6px;
    background: #2d3436;
    color: #fff;
    font-size: 0.6rem;
    padding: 1px 5px;
    border-radius: 8px;
    font-weight: 700;
    box-shadow: 0 2px 4px rgba(0,0,0,0.2);
    border: 1px solid #fff;
    z-index: 5;
}

#${SCRIPT_ID}-panel .node-equip-badge {
    position: absolute;
    top: -6px;
    right: -6px;
    width: 18px;
    height: 18px;
    background: #00b894;
    color: #fff;
    border-radius: 50%;
    display: flex;
    align-items: center;
    justify-content: center;
    font-size: 0.7rem;
    border: 2px solid #fff;
    box-shadow: 0 2px 4px rgba(0,0,0,0.1);
}
#${SCRIPT_ID}-panel .skill-lock-btn {
    position: absolute;
    top: -6px;
    left: -6px;
    width: 18px;
    height: 18px;
    border: 2px solid #fff;
    border-radius: 50%;
    background: #dfe6e9;
    color: #636e72;
    display: flex;
    align-items: center;
    justify-content: center;
    font-size: 0.65rem;
    cursor: pointer;
    z-index: 8;
    transition: all 0.2s ease;
    box-shadow: 0 2px 4px rgba(0,0,0,0.12);
}
#${SCRIPT_ID}-panel .skill-lock-btn:hover {
    transform: scale(1.08);
    background: #74b9ff;
    color: #fff;
}
#${SCRIPT_ID}-panel .skill-lock-btn.locked {
    background: #e67e22;
    color: #fff;
}
#${SCRIPT_ID}-panel .skill-lock-btn i {
    pointer-events: none;
}
#${SCRIPT_ID}-panel .skill-combo-toggle-btn {
    position: absolute;
    top: -6px;
    right: -6px;
    width: 18px;
    height: 18px;
    border: 2px solid #fff;
    border-radius: 50%;
    background: #dfe6e9;
    color: #636e72;
    display: flex;
    align-items: center;
    justify-content: center;
    font-size: 0.7rem;
    cursor: pointer;
    z-index: 8;
    transition: all 0.2s ease;
    box-shadow: 0 2px 4px rgba(0,0,0,0.12);
}
#${SCRIPT_ID}-panel .skill-combo-toggle-btn:hover {
    transform: scale(1.08);
    background: #55efc4;
    color: #0b513f;
}
#${SCRIPT_ID}-panel .skill-combo-toggle-btn.enabled {
    background: #00b894;
    color: #fff;
}
#${SCRIPT_ID}-panel .skill-combo-toggle-btn i {
    pointer-events: none;
}
@media (max-width: 599px), (pointer: coarse), (hover: none) {
    #${SCRIPT_ID}-panel > .rpg-confirm-overlay .rpg-confirm-box {
        width: min(92vw, 340px);
        max-width: min(92vw, 340px);
        padding: 14px 14px;
    }
    #${SCRIPT_ID}-panel > .rpg-confirm-overlay .rpg-confirm-msg {
        font-size: 0.9rem;
        max-height: min(54vh, 320px);
    }
    #${SCRIPT_ID}-panel > .rpg-confirm-overlay .scenario-confirm-title {
        font-size: 0.98rem;
    }
    #${SCRIPT_ID}-panel > .rpg-confirm-overlay .scenario-confirm-detail {
        font-size: 0.82rem;
        padding: 10px 11px;
    }
    #${SCRIPT_ID}-panel > .rpg-confirm-overlay .rpg-confirm-btns {
        gap: 8px;
        flex-wrap: wrap;
    }
    #${SCRIPT_ID}-panel .skill-slots-toolbar-right {
        flex-wrap: wrap;
        justify-content: flex-end;
        gap: 6px;
    }
    #${SCRIPT_ID}-panel .skill-tree-header {
        gap: 8px;
        flex-wrap: wrap;
    }
    #${SCRIPT_ID}-panel .skill-tree-header-controls {
        width: 100%;
        justify-content: space-between;
        gap: 8px;
    }
    #${SCRIPT_ID}-panel .skill-mode-btn {
        padding: 5px 9px;
        font-size: 0.62rem;
    }
    #${SCRIPT_ID}-panel .combo-custom-btn {
        padding: 6px 9px;
        font-size: 0.62rem;
    }
    #${SCRIPT_ID}-panel .skill-lock-btn {
        top: -4px !important;
        left: -4px !important;
        right: auto !important;
        width: 15px !important;
        height: 15px !important;
        min-width: 15px !important;
        min-height: 15px !important;
        border-width: 1.5px !important;
        font-size: 0.55rem !important;
        line-height: 1 !important;
        box-shadow: 0 1px 2px rgba(0,0,0,0.12) !important;
    }
    #${SCRIPT_ID}-panel .skill-node.node-awakening .skill-lock-btn {
        top: -4px !important;
        left: -4px !important;
        width: 16px !important;
        height: 16px !important;
        min-width: 16px !important;
        min-height: 16px !important;
    }
    #${SCRIPT_ID}-panel .skill-combo-toggle-btn {
        top: -4px !important;
        right: -4px !important;
        width: 15px !important;
        height: 15px !important;
        min-width: 15px !important;
        min-height: 15px !important;
        border-width: 1.5px !important;
        font-size: 0.55rem !important;
        line-height: 1 !important;
        box-shadow: 0 1px 2px rgba(0,0,0,0.12) !important;
    }
}

/* 节点名称（直接显示简称） */
#${SCRIPT_ID}-panel .node-name {
    position: absolute;
    bottom: -22px;
    left: 50%;
    transform: translateX(-50%);
    font-size: 0.6rem;
    color: #636e72;
    white-space: nowrap;
    font-weight: 600;
    max-width: 70px;
    overflow: hidden;
    text-overflow: ellipsis;
    text-align: center;
}

/* 技能节点悬浮提示 - 统一样式 */
#${SCRIPT_ID}-panel .skill-node .skill-tooltip {
    position: absolute;
    bottom: 115%;
    left: 50%;
    transform: translateX(-50%) translateY(5px);
    background: rgba(45, 52, 54, 0.98);
    color: #fff;
    padding: 6px 10px;
    border-radius: 6px;
    font-size: 0.75rem;
    width: max-content;
    max-width: 150px;
    z-index: 100;
    pointer-events: none;
    opacity: 0;
    transition: opacity 0.2s, transform 0.2s;
    box-shadow: 0 4px 15px rgba(0,0,0,0.2);
    text-align: center;
    visibility: hidden;
    white-space: nowrap;
}

#${SCRIPT_ID}-panel .skill-node:hover .skill-tooltip {
    opacity: 1;
    visibility: visible;
    transform: translateX(-50%) translateY(0);
}

#${SCRIPT_ID}-panel .skill-node .skill-tooltip::after {
    content: '';
    position: absolute;
    top: 100%;
    left: 50%;
    transform: translateX(-50%);
    border-width: 5px;
    border-style: solid;
    border-color: rgba(45, 52, 54, 0.98) transparent transparent transparent;
}

#${SCRIPT_ID}-panel .skill-node.learned .node-name {
    color: #2d3436;
}

#${SCRIPT_ID}-panel .skill-node.locked .node-name {
    color: #999;
}

#${SCRIPT_ID}-panel .skill-node.node-awakening .node-name {
    bottom: -24px;
    font-size: 0.65rem;
}

/* 锁定状态节点 */
#${SCRIPT_ID}-panel .skill-node.locked {
    opacity: 0.4;
    filter: grayscale(100%) brightness(0.8);
    background: #ccc;
    cursor: pointer;
}

#${SCRIPT_ID}-panel .skill-node.locked:hover {
    opacity: 0.6;
    transform: translateY(-2px);
}

#${SCRIPT_ID}-panel .skill-node.locked .node-level {
    background: #999;
}

/* 锁定的阶位行 */
#${SCRIPT_ID}-panel .tree-row-wrapper.tier-locked {
    opacity: 0.6;
}

#${SCRIPT_ID}-panel .tree-row-wrapper.tier-locked .tier-row {
    background: rgba(200, 200, 200, 0.3);
}

#${SCRIPT_ID}-panel .tier-connector.locked {
    background: linear-gradient(to bottom, #ccc 0%, #aaa 100%);
}

/* 技能弹窗新版操作区样式 */
#${SCRIPT_ID}-panel .skill-actions-new {
    padding: 15px;
    border-top: 1px solid #f0f0f0;
    display: flex;
    flex-direction: column;
    gap: 12px;
    flex-shrink: 0;
    background: #fff;
}

/* 等级控制器 */
#${SCRIPT_ID}-panel .skill-level-control {
    display: flex;
    align-items: center;
    justify-content: space-between;
    padding: 12px 16px;
    background: #f8f9fa;
    border-radius: 12px;
}

#${SCRIPT_ID}-panel .level-cap-hint {
    display: flex;
    align-items: center;
    justify-content: center;
    gap: 6px;
    padding: 8px 12px;
    background: #fff8e6;
    border-radius: 8px;
    color: #e67e22;
    font-size: 0.75rem;
    margin-top: -4px;
}

#${SCRIPT_ID}-panel .skill-level-control.locked {
    justify-content: center;
    color: #b2bec3;
    gap: 8px;
}

#${SCRIPT_ID}-panel .skill-level-control.special {
    justify-content: center;
}

#${SCRIPT_ID}-panel .skill-level-control.special.learned {
    color: #27ae60;
    gap: 6px;
}

#${SCRIPT_ID}-panel .skill-learn-special {
    padding: 10px 28px;
    border: none;
    background: linear-gradient(135deg, #00b894 0%, #00cec9 100%);
    color: #fff;
    border-radius: 8px;
    cursor: pointer;
    font-size: 0.85rem;
    font-weight: 600;
}

#${SCRIPT_ID}-panel .skill-learn-special:hover {
    opacity: 0.9;
}

#${SCRIPT_ID}-panel .level-display {
    display: flex;
    flex-direction: column;
    gap: 2px;
}

#${SCRIPT_ID}-panel .level-label {
    font-size: 0.7rem;
    color: #999;
}

#${SCRIPT_ID}-panel .level-value {
    font-size: 1.1rem;
    font-weight: 700;
    color: #2d3436;
    font-family: var(--font-tech);
}

#${SCRIPT_ID}-panel .level-buttons {
    display: flex;
    gap: 6px;
}

#${SCRIPT_ID}-panel .level-btn {
    width: 36px;
    height: 36px;
    border: 1px solid #e0e0e0;
    background: #fff;
    border-radius: 8px;
    cursor: pointer;
    display: flex;
    align-items: center;
    justify-content: center;
    font-size: 1rem;
    color: #636e72;
}

#${SCRIPT_ID}-panel .level-btn:hover:not(.disabled) {
    background: #f0f0f0;
    border-color: #ccc;
}

#${SCRIPT_ID}-panel .level-btn:active:not(.disabled) {
    background: #e8e8e8;
}

#${SCRIPT_ID}-panel .level-btn.disabled {
    opacity: 0.35;
    cursor: not-allowed;
}

#${SCRIPT_ID}-panel .level-btn.level-up {
    background: linear-gradient(135deg, #00b894 0%, #00cec9 100%);
    border-color: transparent;
    color: #fff;
}

#${SCRIPT_ID}-panel .level-btn.level-up:hover:not(.disabled) {
    opacity: 0.9;
    background: linear-gradient(135deg, #00b894 0%, #00cec9 100%);
}

#${SCRIPT_ID}-panel .level-btn.level-down {
    background: #fff0f0;
    border-color: #ffcccc;
    color: #e74c3c;
}

#${SCRIPT_ID}-panel .level-btn.level-down:hover:not(.disabled) {
    background: #ffe5e5;
}

#${SCRIPT_ID}-panel .level-btn.level-min,
#${SCRIPT_ID}-panel .level-btn.level-max {
    width: 32px;
    font-size: 0.85rem;
}

/* 装备按钮 */
#${SCRIPT_ID}-panel .skill-equip-btn {
    width: 100%;
    padding: 12px;
    border: none;
    border-radius: 10px;
    cursor: pointer;
    font-size: 0.85rem;
    font-weight: 600;
    display: flex;
    align-items: center;
    justify-content: center;
    gap: 6px;
}

#${SCRIPT_ID}-panel .skill-equip-btn.equip {
    background: linear-gradient(135deg, #667eea 0%, #764ba2 100%);
    color: #fff;
}

#${SCRIPT_ID}-panel .skill-equip-btn.equip:hover {
    opacity: 0.9;
}

#${SCRIPT_ID}-panel .skill-equip-btn.unequip {
    background: #f5f5f5;
    color: #666;
    border: 1px solid #e0e0e0;
}

#${SCRIPT_ID}-panel .skill-equip-btn.unequip:hover {
    background: #ffebee;
    border-color: #e57373;
    color: #e74c3c;
}

#${SCRIPT_ID}-panel .combo-skill-picker {
    margin-top: 12px;
    border-top: 1px solid rgba(0, 0, 0, 0.06);
    padding-top: 12px;
    flex: 1 1 auto;
    min-height: 0;
    overflow: hidden;
}

#${SCRIPT_ID}-panel .combo-skill-picker-title {
    font-size: 0.78rem;
    font-weight: 700;
    color: #636e72;
    margin-bottom: 8px;
}

#${SCRIPT_ID}-panel .combo-skill-picker-list {
    display: flex;
    flex-direction: column;
    gap: 8px;
    max-height: 260px;
    overflow-y: auto;
}

#${SCRIPT_ID}-panel .combo-skill-picker-item {
    display: flex;
    align-items: center;
    gap: 10px;
    padding: 10px 12px;
    border-radius: 10px;
    border: 1px solid rgba(59, 66, 89, 0.12);
    background: rgba(255, 255, 255, 0.9);
    cursor: pointer;
    transition: border-color 0.16s ease, transform 0.16s ease, box-shadow 0.16s ease;
}

#${SCRIPT_ID}-panel .combo-skill-picker-item:hover {
    border-color: rgba(9, 132, 227, 0.35);
    transform: translateY(-1px);
    box-shadow: 0 4px 10px rgba(31, 38, 135, 0.08);
}

#${SCRIPT_ID}-panel .combo-skill-picker-info {
    min-width: 0;
    display: flex;
    flex-direction: column;
    gap: 3px;
}

#${SCRIPT_ID}-panel .combo-skill-picker-name {
    font-size: 0.8rem;
    font-weight: 700;
    color: #2d3436;
}

#${SCRIPT_ID}-panel .combo-skill-picker-meta {
    font-size: 0.68rem;
    color: #636e72;
}

    </style>`);
  };

  // \u751F\u6210\u516B\u89D2\u661F\u8DEF\u5F84 - \u5B8C\u5168\u590D\u7528AppleStyle-Star\u7684\u7B97\u6CD5
  const getOctagramPath = (R, rotationOffsetDeg = 0) => {
    let d = "M ";
    let N = 8;
    let K = 3;
    let offsetRad = rotationOffsetDeg * Math.PI / 180;
    let cx = 50;
    let cy = 50;
    for (let i = 0; i <= N; i++) {
      let idx = (i * K) % N;
      let angle = (idx * 2 * Math.PI / N) - Math.PI / 2 + offsetRad;
      let x = cx + Math.cos(angle) * R;
      let y = cy + Math.sin(angle) * R;
      if (i === 0) d += x.toFixed(2) + "," + y.toFixed(2) + " ";
      else d += "L " + x.toFixed(2) + "," + y.toFixed(2) + " ";
    }
    d += "Z";
    return d;
  };

  // Thông báo tải: dùng toastr nếu có, nếu không hiện banner tạm.
  const showScriptLoadNotice = (type, message) => {
    try {
      const win = getCore().window || window;
      const toastrFn = win.toastr && win.toastr[type];
      if (typeof toastrFn === "function") {
        toastrFn.call(win.toastr, message);
        return;
      }
      const doc = win.document || document;
      const noticeId = `${SCRIPT_ID}-load-notice`;
      doc.getElementById(noticeId)?.remove();
      const notice = doc.createElement("div");
      notice.id = noticeId;
      notice.textContent = message;
      notice.style.cssText = "position:fixed;top:18px;right:18px;z-index:2147483647;padding:10px 16px;border-radius:8px;color:#fff;background:" + (type === "error" ? "#b42318" : "#237a57") + ";font:600 13px/1.4 sans-serif;box-shadow:0 4px 16px rgba(0,0,0,.25);";
      (doc.body || doc.documentElement).appendChild(notice);
      setTimeout(() => notice.remove(), type === "error" ? 6000 : 2800);
    } catch (error) {
      try { console.error("[Thanh trạng thái RPG]", message, error); } catch (_) { }
    }
  };

  // \u521D\u59CB\u5316
  const init = () => {
    if (disposed) return;
    const { $ } = getCore();
    if (!$) {
      log.error("Không tìm thấy jQuery, chờ thử lại...");
      setTimeout(init, 500);
      return;
    }
    mountedWindow = getPanelDocument().defaultView || window;
    if ($(`#${SCRIPT_ID}-toggle`).length) {
      log.info("Phát hiện thực thể thanh trạng thái cũ, tiến hành khởi tạo lại");
      try {
        const previousCleanup = mountedWindow === window ? previousScriptCleanup : mountedWindow[SCRIPT_ID + "_cleanup"];
        if (typeof previousCleanup === "function") previousCleanup();
      } catch (error) {
        log.warn("Dọn DOM thanh trạng thái cũ thất bại:", error);
      }
      $(`#${SCRIPT_ID}-toggle, #${SCRIPT_ID}-panel, #${SCRIPT_ID}-styles`).remove();
    }

    log.info("Bắt đầu khởi tạo...");
    injectStyles();
    const initialData = fetchLatestMvuData();
    const shouldShowDoomInitially = isDaMingWorldView(initialData);
    const shouldShowScenarioLedgerInitially = isScenarioLedgerWorldView(initialData);
    const shouldHideRaceChessInitially = shouldHideRaceChessForWorldView(initialData);

    // \u52A0\u8F7D\u5B57\u4F53
    if (!$('link[href*="Libre+Baskerville"]').length) {
      $("head").append('<link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Libre+Baskerville:ital,wght@0,400;0,700;1,400&family=Rajdhani:wght@500;600;700&display=swap">');
    }
    // \u5F3A\u5236\u52A0\u8F7D\u652F\u6301\u9AB0\u5B50\u56FE\u6807\u7684\u65B0\u7248RemixIcon (\u5373\u4F7F\u9875\u9762\u5DF2\u6709\u65E7\u7248)
    if (!$('#rpg-remixicon').length) {
      $("head").append('<link id="rpg-remixicon" rel="stylesheet" href="https://cdn.jsdelivr.net/npm/remixicon@4.2.0/fonts/remixicon.css">');
    }

    const pathData1 = getOctagramPath(35, 0);
    const pathData2 = getOctagramPath(35, 22.5);

    // \u6DFB\u52A0\u60AC\u6D6E\u7403\u548C\u9762\u677F\u5230body - HTML\u5B8C\u5168\u590D\u7528\u539F\u7248\u72B6\u6001\u680F.html
    $("body").append(`
      <div id="${SCRIPT_ID}-toggle" title="Thanh trạng thái">
        <div class="star-container">
          <svg class="icon-svg" viewBox="0 0 100 100" style="overflow:visible !important;display:block !important;visibility:visible !important;">
            <path d="${pathData1}" style="fill:none !important;stroke:#666 !important;stroke-width:2 !important;opacity:0.7 !important;stroke-linecap:round !important;stroke-linejoin:round !important;visibility:visible !important;"></path>
            <path d="${pathData2}" style="fill:none !important;stroke:#666 !important;stroke-width:2 !important;opacity:0.7 !important;stroke-linecap:round !important;stroke-linejoin:round !important;visibility:visible !important;"></path>
            <path id="${SCRIPT_ID}-layer2" d="${pathData2}" style="fill:none !important;stroke:#999 !important;stroke-width:1.5 !important;opacity:1 !important;stroke-linecap:round !important;stroke-linejoin:round !important;visibility:visible !important;stroke-dasharray:100 400;"></path>
            <path id="${SCRIPT_ID}-layer1" d="${pathData1}" style="fill:none !important;stroke:#555 !important;stroke-width:2 !important;opacity:0.8 !important;stroke-linecap:round !important;stroke-linejoin:round !important;visibility:visible !important;stroke-dasharray:100 400;"></path>
            <circle cx="50" cy="50" r="12" style="fill:none !important;stroke:#777 !important;stroke-width:1.5 !important;visibility:visible !important;"></circle>
          </svg>
        </div>
      </div>
      <div id="${SCRIPT_ID}-panel" style="backdrop-filter:none !important;-webkit-backdrop-filter:none !important;">
        <button class="close-btn" id="${SCRIPT_ID}-close" type="button" title="Đóng bảng trạng thái" aria-label="Đóng bảng trạng thái">✕</button>
        <div id="${SCRIPT_ID}-app-frame" style="backdrop-filter:none !important;-webkit-backdrop-filter:none !important;isolation:isolate;">
          <header>
            <div class="header-card-glass">
              <!-- \u53F3\u4FA7\u4FE1\u606F\u533A -->
              <div class="header-right-info">
                <div class="world-info-block">
                  <div class="world-info-row">
                    <i class="ri-time-line"></i>
                    <span class="world-time"></span>
                  </div>
                  <div class="world-info-row">
                    <i class="ri-map-pin-line"></i>
                    <span class="world-location" title=""></span>
                  </div>
                </div>
                <!-- \u68CB\u5B50\u6536\u96C6\u5FBD\u7AE0 -->
                <div class="collection-badge" title="Tiến độ sưu tập quân cờ chủng tộc" style="${shouldHideRaceChessInitially ? 'display:none;' : ''}">
                   <svg class="chess-icon" xmlns="http://www.w3.org/2000/svg" viewBox="0 0 512 512"><path d="M74 208H64a16 16 0 0 0-16 16v16a16 16 0 0 0 16 16h15.94A535.78 535.78 0 0 1 64 384h128a535.78 535.78 0 0 1-15.94-128H192a16 16 0 0 0 16-16v-16a16 16 0 0 0-16-16h-10l33.89-90.38a16 16 0 0 0-15-21.62H144V64h24a8 8 0 0 0 8-8V40a8 8 0 0 0-8-8h-24V8a8 8 0 0 0-8-8h-16a8 8 0 0 0-8 8v24H88a8 8 0 0 0-8 8v16a8 8 0 0 0 8 8h24v32H55.09a16 16 0 0 0-15 21.62zm173.16 251.58L224 448v-16a16 16 0 0 0-16-16H48a16 16 0 0 0-16 16v16L8.85 459.58A16 16 0 0 0 0 473.89V496a16 16 0 0 0 16 16h224a16 16 0 0 0 16-16v-22.11a16 16 0 0 0-8.84-14.31zm92.77-157.78l-3.29 82.2h126.72l-3.29-82.21 24.6-20.79A32 32 0 0 0 496 256.54V198a6 6 0 0 0-6-6h-26.38a6 6 0 0 0-6 6v26h-24.71v-26a6 6 0 0 0-6-6H373.1a6 6 0 0 0-6 6v26h-24.71v-26a6 6 0 0 0-6-6H310a6 6 0 0 0-6 6v58.6a32 32 0 0 0 11.36 24.4zM384 304a16 16 0 0 1 32 0v32h-32zm119.16 155.58L480 448v-16a16 16 0 0 0-16-16H336a16 16 0 0 0-16 16v16l-23.15 11.58a16 16 0 0 0-8.85 14.31V496a16 16 0 0 0 16 16h192a16 16 0 0 0 16-16v-22.11a16 16 0 0 0-8.84-14.31z" fill="currentColor"/></svg>
                   <span class="pill-text">0/16</span>
                </div>
              </div>
              
            <div class="char-header">
              <div class="char-left">
                <div class="avatar">
                  <div class="avatar-placeholder">IMG</div>
                </div>
                <div class="char-details">
                  <h1></h1>
                  <div class="class-tag"><span></span></div>
                </div>
              </div>
              <div class="level-badge"></div>
            </div>
            <div class="vitals-section">
              <div class="hp-container">
                <div class="hp-label">Hit Points</div>
                <div class="hp-bar-bg">
                  <div class="hp-bar-fill" id="hp-bar" style="width: 0%;"></div>
                  <div class="hp-bar-shield" id="hp-shield-bar" style="width: 0%;"></div>
                </div>
                <div class="hp-text">
                  <span class="hp-current" id="hp-current">0</span>
                  <span class="hp-temp" id="hp-temp"></span>
                  <span class="hp-max">/ 0</span>
                </div>
              </div>
              <div class="armor-block">
                <div class="shield-icon" id="armor-val">0</div>
                <div class="armor-label">Armor</div>
                <div class="ac-tooltip">Cấp giáp (AC) chỉ do món trang bị có phẩm chất cao nhất quyết định</div>
              </div>
              <!-- \u672B\u65E5\u65F6\u949F（\u5927\u660E\u5FD7\u5F02，\u4E0EARMOR\u540C\u5217\u5BF9\u9F50） -->
              <div class="doom-clock-badge" title="Đồng hồ tận thế" style="${shouldShowDoomInitially ? '' : 'display:none;'}">
                <svg class="doom-clock-svg" viewBox="0 0 512 512" fill="none" stroke="#2D3436" stroke-width="8" stroke-linecap="round" stroke-linejoin="round">
                  <path class="doom-face" d="M25.563 18.344C111.623 205.977 310.53 404.92 498.219 491 412.14 303.367 213.25 104.405 25.56 18.344zm233.218.312c-10.107 20.728-14.86 46.41-14.28 71.813-15.772 1.7-31.34 5.638-46.188 11.843 5.73 4.408 11.444 8.887 17.125 13.437a147.167 147.167 0 0 1 30.438-6.75c1.915 14.952 5.78 29.334 11.53 42.03.66.582 1.312 1.17 1.97 1.75 6.285-13.29 10.402-28.54 12.375-44.405 16.632 1.05 33.113 4.906 48.688 11.594-6.722 15.56-11.044 31.775-12.125 47.25 13.05-8.806 25.095-20.867 35.312-34.72a148.205 148.205 0 0 1 22.813 18.688 148.786 148.786 0 0 1 13.937 16.125c-14.324 10.39-26.802 22.724-35.844 36.125 16.357-1.143 33.54-5.89 49.908-13.282 7.71 15.614 12.458 32.306 14.28 49.25-17.628 1.644-34.678 5.926-49.374 12.813.753.84 1.5 1.687 2.25 2.53 14.29 6.336 30.652 10.278 47.53 11.813a147.012 147.012 0 0 1-7.343 35.812c4.543 5.688 9.04 11.39 13.44 17.125 7.026-16.736 11.175-34.384 12.467-52.22 23.276-.292 46.424-5.053 65.407-14.31-19.094-9.313-42.4-14.07-65.813-14.314-1.95-19.638-7.352-39.006-16.28-57.062 20.534-11.98 38.688-27.967 50.75-45.844-21.718 1.517-44.895 9.384-65.688 21.375a166.335 166.335 0 0 0-16.437-19.156c-8.01-8.01-16.624-15.04-25.72-21.064C366.3 95.8 374.454 72.146 376 50c-18.6 12.55-35.16 31.694-47.28 53.25-17.77-7.727-36.628-12.197-55.658-13.406.488-25.2-4.255-50.63-14.28-71.188zM109.564 191.062c-6.392 15.302-10.39 31.39-12 47.657-1.793-.055-3.58-.095-5.376-.095-24.04 0-48.083 4.783-67.687 14.344 20.957 10.22 46.978 14.954 72.656 14.25a165.846 165.846 0 0 0 13.563 54.78c-22.225 12.198-42.04 29.117-54.907 48.188 22.76-1.583 47.09-10.154 68.624-23.125a166.203 166.203 0 0 0 20.782 25.343 166.175 166.175 0 0 0 18.75 16.125c-12.562 21.234-20.848 45.084-22.407 67.408 18.357-12.387 34.734-31.193 46.812-52.407 17.742 8.846 36.757 14.286 56.063 16.376.04 23.938 4.824 47.856 14.343 67.375 9.438-19.348 14.222-43.02 14.345-66.75a166.059 166.059 0 0 0 53.625-12.592c-5.738-4.4-11.467-8.864-17.156-13.407a147.242 147.242 0 0 1-37.344 7.44c-1.77-17.947-6.252-35.266-13.47-50.064-7.132 14.626-11.594 31.715-13.405 49.438a146.645 146.645 0 0 1-48.625-14.5c6.94-15.83 11.4-32.36 12.5-48.125-12.898 8.7-24.798 20.598-34.938 34.25a149.029 149.029 0 0 1-15.875-13.783 148.27 148.27 0 0 1-18.53-22.562c13.182-9.96 24.66-21.578 33.124-34.125-14.906 1.037-30.498 5.075-45.53 11.375-6.7-15.384-10.63-31.677-11.813-48.125 15.835-2.107 31.014-6.356 44.188-12.78-13.07-6.375-28.114-10.595-43.813-12.72a147.142 147.142 0 0 1 6.938-32.063c-4.55-5.68-9.03-11.394-13.438-17.125z"/>
                </svg>
                <span class="doom-text">0/1000</span>
              </div>

              <!-- \u526F\u672C\u884C\u52A8\u5377\u8F74（\u5C60\u9F99\u4E0E\u90FD\u5E02\u65E5\u5E38，\u5360\u7528\u672B\u65E5\u65F6\u949F\u5BF9\u5E94\u4F4D\u7F6E） -->
              <div class="scenario-scroll-badge${isSeaWorldView(initialData) ? ' sea-scroll-badge' : ''}" title="Quyển hành động phụ bản" style="${shouldShowScenarioLedgerInitially ? '' : 'display:none;'}">
                <i class="${isSeaWorldView(initialData) ? 'ri-compass-3-line' : 'ri-file-list-3-line'} scenario-scroll-icon" aria-hidden="true"></i>
                <span class="scenario-scroll-count">${isSeaWorldView(initialData) ? '0/101' : '0/60'}</span>
              </div>
            </div>
              <div class="exp-section">
                <div class="exp-text">
                  <span>EXP</span>
                  <span id="exp-val">0 / 0</span>
                </div>
                <div class="exp-track">
                  <div class="exp-fill" id="exp-bar" style="width: 0%;"></div>
                </div>
              </div>
              <!-- \u9876\u90E8Buff\u56FE\u6807\u680F -->
              <div class="buff-bar-container">
              </div>
            </div>
            </header>
            <main>
              <div id="view-dashboard" class="view-section active">
                <div class="stats-dashboard">
                <div class="primary-stats">
                  <div class="p-stat-card atk">
                    <div class="p-stat-label"><i class="ri-sword-line"></i> Tấn công (ATK)</div>
                    <div class="p-stat-value" id="atk-val">Không vũ khí</div>
                    <div class="p-stat-sub"></div>
                  </div>
                  <div class="p-stat-card phy">
                    <div class="p-stat-label"><i class="ri-shield-line"></i> Giảm sát thương vật lý (RES)</div>
                    <div class="p-stat-value">0%</div>
                    <div class="p-stat-sub"></div>
                  </div>
                  <div class="p-stat-card mag">
                    <div class="p-stat-label"><i class="ri-magic-line"></i> Giảm sát thương ma pháp (M.RES)</div>
                    <div class="p-stat-value">0%</div>
                    <div class="p-stat-sub">M.DEF 0</div>
                  </div>
                </div>
                <div class="crit-stats-row">
                  <div class="cs-card attack-count-card">
                    <i class="ri-sword-line cs-icon"></i>
                    <div class="cs-value">1<small style="color:#2D3436;">lần</small></div>
                    <div class="cs-label-line">
                      <div class="cs-label">Số lần tấn công</div>
                      <button type="button" class="attack-count-info-trigger" aria-label="Xem giải thích tăng trưởng số lần tấn công" aria-expanded="false">!</button>
                    </div>
                    <div class="attack-count-tooltip" role="tooltip">Số lần tấn công sẽ tự tăng ở <strong>cấp 20</strong> / <strong>cấp 50</strong></div>
                  </div>
                  <div class="cs-card">
                    <i class="ri-flashlight-line cs-icon"></i>
                    <div class="cs-value">1.5<small style="color:#2D3436;">x</small></div>
                    <div class="cs-label">Sát thương chí mạng</div>
                  </div>
                  <div class="cs-card">
                    <i class="ri-dice-line cs-icon"></i>
                    <div class="cs-value cs-combined-value">
                      <span class="cs-threshold-main">10</span>
                      <span class="cs-value-separator">/</span>
                      <span class="cs-rate-value">0%</span>
                    </div>
                    <div class="cs-label cs-combined-label">Ngưỡng chí mạng / Tỷ lệ chí mạng</div>
                  </div>
                </div>
                <div class="compact-attr-grid">
                  <div class="c-attr-card">
                    <div class="c-attr-name">Sức mạnh</div>
                    <div class="c-attr-mod">10</div>
                    <div class="c-attr-score">STR</div>
                  </div>
                  <div class="c-attr-card">
                    <div class="c-attr-name">Nhanh nhẹn</div>
                    <div class="c-attr-mod">10</div>
                    <div class="c-attr-score">DEX</div>
                  </div>
                  <div class="c-attr-card">
                    <div class="c-attr-name">Thể chất</div>
                    <div class="c-attr-mod">10</div>
                    <div class="c-attr-score">CON</div>
                  </div>
                  <div class="c-attr-card">
                    <div class="c-attr-name">Trí lực</div>
                    <div class="c-attr-mod">10</div>
                    <div class="c-attr-score">INT</div>
                  </div>
                  <div class="c-attr-card">
                    <div class="c-attr-name">Cảm nhận</div>
                    <div class="c-attr-mod">10</div>
                    <div class="c-attr-score">WIS</div>
                  </div>
                  <div class="c-attr-card">
                    <div class="c-attr-name">Mị lực</div>
                    <div class="c-attr-mod">10</div>
                    <div class="c-attr-score">CHA</div>
                  </div>
                </div>
                <div class="attr-points-row">
                  <span class="attr-points-label">Điểm thuộc tính khả dụng</span>
                  <span class="attr-points-value" id="attr-points">0</span>
                  <span class="attr-points-add" id="attr-points-add-btn" style="display:none"><i class="ri-add-circle-fill"></i></span>
                  <span class="rp-divider"></span>
                  <span class="attr-points-label">RP</span>
                  <span class="attr-points-value rp-value" id="rp-points">0</span>
                </div>
                <div class="section-title" style="margin-top: 20px;"><span><i class="ri-user-star-line"></i> Đặc chất</span></div>
                <div class="traits-summary" id="traits-summary">
                  <div class="traits-empty"><i class="ri-ghost-line"></i> Chưa có đặc chất</div>
                </div>
              </div>
            </div>
            <div id="view-traits" class="view-section">
              <div class="traits-page">
                <div class="traits-page-header">
                  <div class="traits-page-title"><i class="ri-user-star-line"></i> Đặc chất</div>
                  <div class="traits-page-actions">
                    <span class="traits-rp-badge" id="traits-rp-badge"><i class="ri-copper-coin-line"></i> <span id="traits-rp-val">0</span> RP</span>
                    <button class="traits-shop-btn" id="traits-page-wild-btn" style="display:none"><i class="ri-stack-line"></i> Sổ Bài Định Mệnh</button>
                    <button class="traits-shop-btn equip-shop-btn" id="traits-page-equip-shop-btn"><i class="ri-sword-line"></i> Cửa hàng trang bị</button>
                    <button class="traits-shop-btn" id="traits-page-shop-btn"><i class="ri-store-2-line"></i> Cửa hàng đặc chất</button>
                  </div>
                </div>
                <div class="traits-slot-info" id="traits-slot-info"></div>
                <div class="traits-list" id="traits-page-list">
                  <div class="traits-empty"><i class="ri-ghost-line"></i> Chưa có đặc chất</div>
                </div>
              </div>
            </div>
            <div id="view-inventory" class="view-section">
              <div class="visual-gear-container">
                <div class="equip-slot-small gear-absolute pos-shoulder type-armor">
                  <div class="slot-icon">${GameIcons.icon('shoulder')}</div>
                  <div class="slot-label">Đầu vai</div>
                </div>
                <div class="equip-slot-small gear-absolute pos-top type-armor">
                  <div class="slot-icon">${GameIcons.icon('chest')}</div>
                  <div class="slot-label">Áo trên</div>
                </div>
                <div class="equip-slot-small gear-absolute pos-belt type-armor">
                  <div class="slot-icon">${GameIcons.icon('belt')}</div>
                  <div class="slot-label">Đai lưng</div>
                </div>
                <div class="equip-slot-small gear-absolute pos-bottom type-armor">
                  <div class="slot-icon">${GameIcons.icon('legs')}</div>
                  <div class="slot-label">Đồ dưới</div>
                </div>
                <div class="equip-slot-small gear-absolute pos-shoes type-armor">
                  <div class="slot-icon">${GameIcons.icon('boots')}</div>
                  <div class="slot-label">Giày</div>
                </div>
                <div class="equip-slot-small gear-absolute pos-neck type-acc">
                  <div class="slot-icon">${GameIcons.icon('necklace')}</div>
                  <div class="slot-label">Dây chuyền</div>
                </div>
                <div class="equip-slot-small gear-absolute pos-offhand type-weapon" style="display: none;">
                  <div class="slot-icon">${GameIcons.icon('weapon')}</div>
                  <div class="slot-label">Tay phụ</div>
                </div>
                <div class="equip-slot-small gear-absolute pos-wrist type-acc">
                  <div class="slot-icon">${GameIcons.icon('bracelet')}</div>
                  <div class="slot-label">Vòng tay</div>
                </div>
                <div class="equip-slot-small gear-absolute pos-ring type-acc">
                  <div class="slot-icon">${GameIcons.icon('ring')}</div>
                  <div class="slot-label">Nhẫn</div>
                </div>
                <div class="equip-slot-small gear-absolute pos-special type-special">
                  <div class="slot-icon">${GameIcons.icon('special-slot')}</div>
                  <div class="slot-label">Đặc biệt</div>
                </div>
                <div class="equip-slot-small gear-absolute pos-weapon type-weapon">
                  <div class="slot-icon">${GameIcons.icon('weapon')}</div>
                  <div class="slot-label">Vũ khí</div>
                </div>
              </div>
              <div class="inv-container">
                <div class="inv-header">
                  <div class="inv-filter">
                    <div class="filter-item active" data-filter="equipment">Hòm trang bị</div>
                    <div class="filter-item" data-filter="items">Đạo cụ</div>
                    <div class="filter-item" data-filter="warehouse">Kho</div>
                  </div>
                  <div class="inv-header-right">
                    <button class="inv-batch-btn" id="inv-batch-destroy-btn" title="Phá hủy hàng loạt"><i class="ri-delete-bin-line"></i></button>
                    <button class="inv-batch-btn inv-warehouse-btn" id="inv-batch-warehouse-btn" title="Đưa vào kho"><i class="ri-inbox-archive-line"></i></button>
                    <div class="inv-gold-display">
                      <i class="ri-copper-coin-line"></i>
                      <span class="gold-amount">0</span>
                    </div>
                  </div>
                </div>
                <div class="inv-grid" data-view="equipment">
                </div>
              </div>
            </div>
            <div id="view-skills" class="view-section">
              <div class="skill-container">
                <div class="skill-slots-section">
                  <div class="skill-slots-toolbar">
                    <div class="skill-slots-toolbar-right">
                      <div class="skill-mode-switch" id="skill-mode-switch">
                        <button type="button" class="skill-mode-btn active" data-skill-mode="classic">Cổ điển</button>
                        <button type="button" class="skill-mode-btn" data-skill-mode="combo">Tổ hợp</button>
                      </div>
                      <button type="button" class="combo-custom-btn" id="combo-custom-btn" style="display:none">Tự động chuyển nhóm</button>
                    </div>
                  </div>
                  <div class="section-title"><i class="ri-sword-fill"></i> Ô kỹ năng chủ chiến (7)</div>
                  <div class="slots-grid" id="main-skill-slots">
                    <!-- Populated by JS -->
                  </div>
                  <div class="combo-advanced-header">
                    <div class="section-title combo-advanced-title" style="margin:0"><i class="ri-stack-fill"></i> Nhóm kỹ năng cao cấp</div>
                  </div>
                  <div class="slots-grid combo-advanced-grid" id="combo-advanced-slots" style="display:none">
                    <!-- Populated by JS -->
                  </div>
                  <div class="section-title" style="margin-top:25px"><i class="ri-blaze-fill"></i> Ô thức tỉnh/áo nghĩa (2)</div>
                  <div class="slots-grid" id="awakening-slots">
                    <!-- Populated by JS -->
                  </div>
                </div>

                <div class="skill-tree-header">
                  <div class="section-title"><i class="ri-organization-chart"></i> Cây kỹ năng</div>
                  <div class="skill-tree-header-controls">
                    <div class="sp-display">
                      <span>SP</span>
                      <span class="sp-value" id="sp-val">0 / 0</span>
                    </div>
                  </div>
                </div>
                <div class="skill-tree-list" id="skill-tree-body">
                  <!-- Populated by JS -->
                </div>
                <div class="skill-tree-footer">
                  <button class="sp-reset-new"><i class="ri-refresh-line"></i> Đặt lại toàn bộ điểm kỹ năng</button>
                  <button class="skill-preset-import-btn" style="display:none"><i class="ri-upload-2-line"></i> Nhập preset mở đầu</button>
                  <button class="skill-preset-export-btn"><i class="ri-download-2-line"></i> Xuất preset mở đầu</button>
                  <input class="skill-preset-file-input" type="file" accept=".json,application/json" style="display:none;" />
                </div>
                <!-- \u6280\u80FD\u6811\u91CD\u65B0\u751F\u6210\u9762\u677F (\u5F39\u7A97) -->
                <div class="skill-regen-overlay" id="skill-regen-overlay" style="display:none;">
                  <div class="skill-regen-modal">
                    <div class="skill-regen-header">
                      <span><i class="ri-magic-line"></i> Sinh lại cây kỹ năng</span>
                      <button class="skill-regen-close" id="skill-regen-close"><i class="ri-close-line"></i></button>
                    </div>
                    <div class="skill-regen-body">
                      <div class="skill-regen-warning">
                        <i class="ri-error-warning-line"></i>
                        Sau khi sinh sẽ hiển thị bản xem trước trước; chỉ khi xác nhận mới thay thế cây kỹ năng hiện tại.
                      </div>
                      <div class="skill-regen-field">
                        <label>Tên nghề *</label>
                        <input type="text" id="regen-class-name" placeholder="Ví dụ: Tà thuật sĩ, Thích khách ảnh nghệ..." />
                      </div>
                      <div class="skill-regen-field">
                        <label>Phong cách chiến đấu</label>
                        <div class="regen-style-tags" id="regen-combat-styles">
                          <span class="regen-tag" data-style="Cận chiến vật lý">Cận chiến vật lý</span>
                          <span class="regen-tag" data-style="Tầm xa vật lý">Tầm xa vật lý</span>
                          <span class="regen-tag" data-style="Sát thương ma pháp">Sát thương ma pháp</span>
                          <span class="regen-tag" data-style="Triệu hồi/Hỗ trợ">Triệu hồi/Hỗ trợ</span>
                          <span class="regen-tag" data-style="Kiểu hỗn hợp">Kiểu hỗn hợp</span>
                        </div>
                      </div>
                      <div class="skill-regen-field">
                        <label>Vũ khí/môi giới chính</label>
                        <input type="text" id="regen-weapon" placeholder="Ví dụ: song kiếm, pháp trượng, quyền sáo, súng..." />
                      </div>
                      <div class="skill-regen-field">
                        <label>Mô tả phong cách nghề</label>
                        <textarea id="regen-class-style" placeholder="Mô tả đặc sắc, cách chiến đấu, phong cách kỹ năng của nghề này...&#10;Ví dụ: giỏi dùng phép mô phỏng bóng, dịch chuyển xuyên chiến trường, ra tay chớp nhoáng" rows="3"></textarea>
                      </div>
                      <div class="skill-regen-field">
                        <label>Yêu cầu phong cách bổ sung (tùy chọn)</label>
                        <textarea id="regen-flavor" placeholder="Yêu cầu bổ sung về phong cách đặt tên kỹ năng, mô tả hiệu ứng đặc biệt..." rows="2"></textarea>
                      </div>
                      <div class="regen-mode-card">
                        <label class="regen-mode-switch">
                          <span class="regen-mode-track">
                            <input type="checkbox" id="regen-use-preset-worldbook" />
                            <span class="regen-mode-slider"></span>
                          </span>
                          <span class="regen-mode-name" id="regen-mode-name">Chế độ tiêu chuẩn</span>
                        </label>
                        <div class="regen-mode-hint standard" id="regen-mode-hint">
                          <i class="ri-shield-check-line"></i>
                          Không kèm preset và worldbook, tỷ lệ sinh thành công cao hơn nhưng không thể phá giới hạn
                        </div>
                      </div>
                    </div>
                    <div class="skill-regen-footer">
                      <div class="skill-regen-timer" id="regen-timer" style="display:none;">
                        <i class="ri-loader-4-line regen-spin"></i> Đang sinh... <span id="regen-timer-val">0</span>s
                      </div>
                      <div class="skill-regen-error" id="regen-error" style="display:none;"></div>
                      <button class="skill-regen-submit" id="skill-regen-submit"><i class="ri-magic-line"></i> Bắt đầu sinh</button>
                    </div>
                  </div>
                </div>
                <!-- \u6280\u80FD\u6811\u9884\u89C8\u9762\u677F -->
                <div class="skill-preview-overlay" id="skill-preview-overlay" style="display:none;">
                  <div class="skill-preview-modal">
                    <div class="skill-preview-header">
                      <span><i class="ri-eye-line"></i> Xem trước cây kỹ năng mới</span>
                      <button class="skill-preview-close" id="skill-preview-close"><i class="ri-close-line"></i></button>
                    </div>
                    <div class="skill-preview-info">
                      <i class="ri-information-line"></i>
                      <span>Hãy kiểm tra cây kỹ năng vừa sinh; nếu không có vấn đề, bấm “Xác nhận thay thế” để áp dụng cho nhân vật.</span>
                    </div>
                    <div class="skill-preview-body">
                      <div id="skill-preview-tree"></div>
                    </div>
                    <div class="skill-preview-footer">
                      <button class="skill-preview-regen" id="skill-preview-regen"><i class="ri-refresh-line"></i> Sinh lại</button>
                      <button class="skill-preview-cancel" id="skill-preview-cancel">Bỏ qua</button>
                      <button class="skill-preview-confirm" id="skill-preview-confirm"><i class="ri-check-line"></i> Xác nhận thay thế</button>
                    </div>
                  </div>
                </div>
              </div>
            </div>
            <div id="view-quests" class="view-section">
              <div class="quest-container">
                <div class="quest-list" id="quest-list-body">
                  <!-- Populated by JS -->
                </div>
              </div>
              <div class="diff-container">
                <div class="diff-header">
                  <i class="ri-sword-line"></i> Điều chỉnh độ khó
                </div>
                <div class="diff-presets"></div>
                <div class="diff-tiers" id="diff-tiers-body"></div>
              </div>
            </div>
            <div style="height: 100px;"></div>
          </main>
          <div class="floating-menu">
            <div class="menu-item active" data-tab="0">●</div>
            <div class="menu-item" data-tab="1">✠</div>
            <div class="menu-item" data-tab="2">❖</div>
            <div class="menu-item" data-tab="3">✦</div>
            <div class="menu-item" data-tab="4">⚙</div>
          </div>
        </div>
      </div>
    `);

    const $btn = $(`#${SCRIPT_ID}-toggle`);
    const $panel = $(`#${SCRIPT_ID}-panel`);
    const panelView = $panel[0]?.ownerDocument?.defaultView;
    const syncViewport = () => {
      if ($panel[0]?.classList?.contains('visible')) syncStatusPanelViewport($panel[0]);
    };
    if (panelView) {
      for (const [target, event] of [[panelView, 'resize'], [panelView.visualViewport, 'resize'], [panelView.visualViewport, 'scroll']]) {
        if (!target || typeof target.addEventListener !== 'function') continue;
        target.addEventListener(event, syncViewport);
        _cleanupRefs.docEvents.push({ target, event, handler: syncViewport });
      }
    }
    bindThemeSync();
    localizeStatusBarDom();

    log.debug("Kiểm tra khởi tạo nút nổi:");
    log.debug("  - Phần tử $btn:", $btn.length > 0 ? "tồn tại" : "không tồn tại");

    // \u6062\u590D\u4FDD\u5B58\u7684\u4F4D\u7F6E
    const savedPos = loadPosition();
    if (savedPos && savedPos.left) {
      const btn = $btn[0];
      btn.style.setProperty("left", savedPos.left, "important");
      btn.style.setProperty("top", savedPos.top, "important");
      btn.style.setProperty("right", "auto", "important");
      btn.style.setProperty("bottom", "auto", "important");
      log.debug("Khôi phục vị trí đã lưu:", savedPos);
    }

    // \u62D6\u62FD\u903B\u8F91
    let isDragging = false;
    let startX = 0, startY = 0, startLeft = 0, startTop = 0;

    const onPointerMove = (e) => {
      if (!isDragging) return;
      e.cancelable && e.preventDefault();
      const dx = e.screenX - startX;
      const dy = e.screenY - startY;
      if (Math.abs(dx) > 5 || Math.abs(dy) > 5) {
        $btn.addClass("is-dragging");
      }
      if ($btn.hasClass("is-dragging")) {
        let newX = startLeft + dx;
        let newY = startTop + dy;
        const win = $btn[0].ownerDocument.defaultView || window;
        const maxX = win.innerWidth - 60 - 5;
        const maxY = win.innerHeight - 60 - 5;
        newX = Math.max(5, Math.min(newX, maxX));
        newY = Math.max(5, Math.min(newY, maxY));
        const btn = $btn[0];
        btn.style.setProperty("left", newX + "px", "important");
        btn.style.setProperty("top", newY + "px", "important");
        btn.style.setProperty("right", "auto", "important");
        btn.style.setProperty("bottom", "auto", "important");
      }
    };

    const onPointerUp = (e) => {
      const btn = $btn[0];
      const win = btn.ownerDocument.defaultView || window;
      win.removeEventListener("pointermove", onPointerMove);
      win.removeEventListener("pointerup", onPointerUp);
      win.removeEventListener("pointercancel", onPointerUp);
      if (btn.releasePointerCapture) {
        try { btn.releasePointerCapture(e.pointerId); } catch (err) { }
      }
      $btn.css("transition", "");
      if ($btn.hasClass("is-dragging")) {
        const rect = btn.getBoundingClientRect();
        savePosition(rect.left + "px", rect.top + "px");
        setTimeout(() => $btn.removeClass("is-dragging"), 50);
      } else if (e.type === "pointerup") {
        state.toggle();
      }
      isDragging = false;
    };

    // Tooltip \u667A\u80FD\u5B9A\u4F4D
    $(getPanelDocument()).on('mouseenter.rpgStatusBar', `#${SCRIPT_ID}-panel .buff-icon-item`, function () {
      const $this = $(this);
      const $panel = $this.closest(`#${SCRIPT_ID}-app-frame`);

      if ($panel.length) {
        const itemRect = this.getBoundingClientRect();
        const panelRect = $panel[0].getBoundingClientRect();
        const relativeLeft = itemRect.left - panelRect.left;
        const panelWidth = panelRect.width;

        $this.removeClass('pos-left pos-right');

        // \u5982\u679C\u8DDD\u79BB\u5DE6\u4FA7\u5C0F\u4E8E90px (Tooltip\u5BBD\u7684\u4E00\u534A)，\u5C31\u5DE6\u5BF9\u9F50
        if (relativeLeft < 90) {
          $this.addClass('pos-left');
        }
        // \u5982\u679C\u8DDD\u79BB\u53F3\u4FA7\u5C0F\u4E8E90px，\u5C31\u53F3\u5BF9\u9F50
        else if (panelWidth - relativeLeft - itemRect.width < 90) {
          $this.addClass('pos-right');
        }
      }
    });

    $btn[0].addEventListener("pointerdown", (e) => {
      if (e.button !== 0 && e.pointerType === "mouse") return;
      e.cancelable && e.preventDefault();
      e.stopPropagation();
      isDragging = true;
      startX = e.screenX;
      startY = e.screenY;
      const rect = $btn[0].getBoundingClientRect();
      startLeft = rect.left;
      startTop = rect.top;
      if ($btn[0].setPointerCapture) {
        try { $btn[0].setPointerCapture(e.pointerId); } catch (err) { }
      }
      const win = $btn[0].ownerDocument.defaultView || window;
      win.addEventListener("pointermove", onPointerMove);
      win.addEventListener("pointerup", onPointerUp);
      win.addEventListener("pointercancel", onPointerUp);
    });

    $btn[0].addEventListener("touchstart", (e) => { e.preventDefault(); }, { passive: false });

    // \u5173\u95ED\u6309\u94AE
    $(`#${SCRIPT_ID}-close`).on("click", () => state.setState("collapsed"));

    // \u70B9\u51FB\u80CC\u666F\u5173\u95ED
    $panel.on("click", (e) => {
      if (e.target === $panel[0]) state.setState("collapsed");
    });

    // PC\u7AEF\u6A21\u62DF\u624B\u673A\u62D6\u62FD\u6EDA\u52A8（main\u5185\u5BB9\u533A\u57DF）
    {
      const mainEl = $panel[0].querySelector('main');
      if (mainEl) {
        let startY = 0, startScroll = 0, moved = false, pointerId = -1;

        mainEl.addEventListener('pointerdown', (e) => {
          if (e.pointerType === 'touch') return;
          if (e.target.closest('button, a, input, select, textarea, .menu-item, .floating-menu')) return;
          pointerId = e.pointerId;
          moved = false;
          startY = e.clientY;
          startScroll = mainEl.scrollTop;
        });

        const parentDoc = $panel[0].ownerDocument;
        const onDocPointerMove = (e) => {
          if (e.pointerId !== pointerId) return;
          const dy = e.clientY - startY;
          if (Math.abs(dy) > 5) {
            moved = true;
            mainEl.scrollTop = startScroll - dy;
          }
        };
        const onDocPointerUp = (e) => {
          if (e.pointerId !== pointerId) return;
          pointerId = -1;
        };
        parentDoc.addEventListener('pointermove', onDocPointerMove);
        parentDoc.addEventListener('pointerup', onDocPointerUp);
        _cleanupRefs.docEvents.push(
          { target: parentDoc, event: 'pointermove', handler: onDocPointerMove },
          { target: parentDoc, event: 'pointerup', handler: onDocPointerUp }
        );

        mainEl.addEventListener('click', (e) => {
          if (moved) { e.stopPropagation(); e.preventDefault(); moved = false; }
        }, true);
      }
    }

    // Tab\u5207\u6362 - \u7EDF\u4E00\u8D70\u540C\u4E00\u5957\u903B\u8F91，\u907F\u514D\u5916\u90E8\u811A\u672C\u76F4\u63A5\u6539 class \u5BFC\u81F4\u72B6\u6001\u4E0D\u540C\u6B65
    const openPanelTab = (tabIndex, options = {}) => {
      const normalizedTabIndex = Number.isFinite(Number(tabIndex)) ? Number(tabIndex) : 0;
      const $main = $panel.find("main");
      if (!$main.length) return false;

      if (options.preserveScroll !== false) {
        _panelTabState.scrollPositions[_panelTabState.currentTabIndex] = $main.scrollTop();
      }

      $panel.find(".menu-item").removeClass("active");
      $panel.find(`.menu-item[data-tab="${normalizedTabIndex}"]`).addClass("active");
      $panel.find(".view-section").removeClass("active");
      if (normalizedTabIndex === 0) $panel.find("#view-dashboard").addClass("active");
      else if (normalizedTabIndex === 1) $panel.find("#view-traits").addClass("active");
      else if (normalizedTabIndex === 2) $panel.find("#view-inventory").addClass("active");
      else if (normalizedTabIndex === 3) $panel.find("#view-skills").addClass("active");
      else if (normalizedTabIndex === 4) $panel.find("#view-quests").addClass("active");

      if (normalizedTabIndex === 1) {
        // Switch to Traits Tab
        updateTraitsPageUI();
      }
      if (normalizedTabIndex === 3) {
        // Switch to Skills Tab
        refreshStatusBar();
      }
      if (normalizedTabIndex === 4) {
        // Switch to Quests Tab
        refreshStatusBar();
      }

      // \u6062\u590D\u76EE\u6807tab\u7684\u6EDA\u52A8\u4F4D\u7F6E
      const savedPos = _panelTabState.scrollPositions[normalizedTabIndex] || 0;
      $main.scrollTop(savedPos);

      _panelTabState.currentTabIndex = normalizedTabIndex;
      return true;
    };
    window[SCRIPT_ID + "_openTab"] = (tabIndex) => openPanelTab(tabIndex);

    $panel.find(".menu-item").on("click", function () {
      openPanelTab(parseInt($(this).data("tab")));
    });

    // ========== \u96BE\u5EA6\u8C03\u63A7\u4E8B\u4EF6 ==========
    $panel.on('click', '.diff-btn', async function () {
      const preset = $(this).data('preset');
      const data = fetchLatestMvuData();
      const diffPresets = getDiffPresetsByMode(data);
      const charLevel = Math.max(1, Number(data?.\u4EBA\u7269?.\u7B49\u7EA7) || 1);
      const unlocked = isDifficultyUnlocked(preset, charLevel, data);
      const unlockLevel = getDifficultyUnlockLevel(preset, data);
      if (!unlocked) {
        const label = diffPresets[preset]?.label || 'Độ khó này';
        showToast('error', `${label} cần nhân vật đạt Lv.${unlockLevel} mới mở khóa`);
        return;
      }
      if (preset === 'custom') {
        // \u5207\u6362\u5230\u81EA\u5B9A\u4E49\u6A21\u5F0F：\u76F4\u63A5\u8BFB\u53D6\u5F53\u524D MVU \u500D\u7387，\u5C55\u793A\u7F16\u8F91\u5668
        $panel.find('.diff-btn').removeClass('active');
        $(this).addClass('active');
        const \u500D\u7387 = data?.\u7CFB\u7EDF\u914D\u7F6E?.\u654C\u4EBA\u500D\u7387 || getDiffPresetData('easy', data);
        const $body = $panel.find('#diff-tiers-body');
        $body.empty();
        renderCustomDiffEditor($body, \u500D\u7387);
        return;
      }
      const \u500D\u7387 = getDiffPresetData(preset, data);
      if (!\u500D\u7387) return;
      if (await saveDifficultyToMvu(\u500D\u7387, preset, data)) {
        $panel.find('.diff-btn').removeClass('active');
        $(this).addClass('active');
        const nextData = _.cloneDeep(data || {});
        _.set(nextData, ['\u7CFB\u7EDF\u914D\u7F6E', '\u654C\u4EBA\u500D\u7387'], \u500D\u7387);
        renderDifficultyPanel(nextData);
        setTimeout(refreshStatusBar, 80);
        showToast('success', `Đã chuyển sang chế độ ${diffPresets[preset].label}`);
      }
    });

    // \u81EA\u5B9A\u4E49\u96BE\u5EA6\u6309\u94AE\u8C03\u8282
    $panel.on('click', '.diff-adjust-btn', function () {
      const $btn = $(this);
      const $stepper = $btn.closest('.diff-custom-stepper');
      if (!$stepper.length) return;

      const tier = $stepper.data('tier');
      const stat = $stepper.data('stat');
      const min = parseFloat($stepper.attr('data-min'));
      const max = parseFloat($stepper.attr('data-max'));
      const step = parseFloat($stepper.attr('data-step')) || 0.1;
      const mult = parseFloat($btn.attr('data-mult')) || 1;
      const digits = (String(step).split('.')[1] || '').length;

      let cur = parseFloat($stepper.attr('data-value'));
      if (!Number.isFinite(cur)) cur = 1;
      let next = cur + step * mult;
      next = Math.min(max, Math.max(min, next));
      next = parseFloat(next.toFixed(digits));

      $stepper.attr('data-value', next);
      $panel.find(`.diff-slider-val[data-tier="${tier}"][data-stat="${stat}"]`).text(formatDiffValue(next));
    });

    // \u81EA\u5B9A\u4E49\u96BE\u5EA6\u4FDD\u5B58
    $panel.on('click', '.diff-custom-save', async function () {
      const data = fetchLatestMvuData();
      const \u500D\u7387 = collectCustomDiffFromEditor($panel);
      if (await saveDifficultyToMvu(\u500D\u7387, 'custom', data)) {
        const nextData = _.cloneDeep(data || {});
        _.set(nextData, ['\u7CFB\u7EDF\u914D\u7F6E', '\u654C\u4EBA\u500D\u7387'], \u500D\u7387);
        renderDifficultyPanel(nextData);
        setTimeout(refreshStatusBar, 80);
        showToast('success', 'Đã lưu độ khó tùy chỉnh');
      }
    });

    // ========== \u5C5E\u6027\u70B9\u5206\u914D ==========
    $panel.on('click', '#attr-points-add-btn', function (e) {
      e.stopPropagation();
      const $grid = $panel.find('.compact-attr-grid');
      $grid.toggleClass('allocating');
    });

    $panel.on('click', '.compact-attr-grid.allocating .c-attr-card', async function (e) {
      e.stopPropagation();
      if (attributeMutationInFlight) {
        showToast('info', 'Đang lưu điểm thuộc tính trước, vui lòng chờ');
        return;
      }
      attributeMutationInFlight = true;
      try {
      const attrName = String($(this).attr('data-attr') || $(this).data('attr') || '');
      if (!attrName) return;
      const data = fetchLatestMvuData();
      const base = parseInt(data?.\u4EBA\u7269?.\u5C5E\u6027?.[attrName], 10);
      const currentBase = Number.isFinite(base) ? base : (parseInt($(this).attr('data-base'), 10) || 10);
      if (currentBase >= 30) return;
      const pts = data?.\u4EBA\u7269?.\u5C5E\u6027?.\u5C5E\u6027\u70B9 || 0;
      if (pts <= 0) return;

      const patches = [
          { op: 'replace', path: `/\u4EBA\u7269/\u5C5E\u6027/${encodeJsonPointerToken(attrName)}`, value: currentBase + 1 },
        { op: 'replace', path: '/\u4EBA\u7269/\u5C5E\u6027/\u5C5E\u6027\u70B9', value: pts - 1 }
      ];

      // \u5982\u679C\u52A0\u7684\u662F\u4F53\u8D28，\u9700\u8981\u91CD\u7B97\u751F\u547D\u503C\u4E0A\u9650
      if (attrName === '\u4F53\u8D28') {
        const \u4EBA\u7269 = data?.\u4EBA\u7269 || {};
        const \u79CD\u65CF = \u4EBA\u7269.\u79CD\u65CF || '';
        const \u7B49\u7EA7 = parseInt(\u4EBA\u7269.\u7B49\u7EA7, 10) || 1;
        const new\u4F53\u8D28 = currentBase + 1;
        const \u88C5\u5907\u5217\u8868 = \u4EBA\u7269.\u88C5\u5907\u5217\u8868 || {};
        const bonuses = collectAllEquipBonuses(\u88C5\u5907\u5217\u8868);
        const hpBonus = bonuses['\u751F\u547D\u503C\u4E0A\u9650'] || 0;

        const newMaxHP = calcHpByMode(\u4EBA\u7269, data, hpBonus, new\u4F53\u8D28);

        const oldMaxHP = Math.max(parseFloat(\u4EBA\u7269.\u751F\u547D\u503C\u4E0A\u9650) || 1, 1);
        if (oldMaxHP !== newMaxHP) {
          // \u5F53\u524D\u751F\u547D\u503C\u6309\u6BD4\u4F8B\u7F29\u653E
          const \u5F53\u524DHP = parseFloat(\u4EBA\u7269.\u5F53\u524D\u751F\u547D\u503C) || 0;
          const ratio = \u5F53\u524DHP / oldMaxHP;
          const newCurrentHP = Math.max(1, Math.min(newMaxHP, Math.round(ratio * newMaxHP)));

          patches.push({ op: 'replace', path: '/\u4EBA\u7269/\u751F\u547D\u503C\u4E0A\u9650', value: newMaxHP });
          patches.push({ op: 'replace', path: '/\u4EBA\u7269/\u5F53\u524D\u751F\u547D\u503C', value: newCurrentHP });
          log.info(`[Cộng điểm] Thể chất +1: giới hạn sinh lực ${oldMaxHP} → ${newMaxHP}`);
        }
      }

      const success = await applyMvuPatches(patches);
      if (success) {
        $(this).attr('data-base', currentBase + 1);
        $(this).data('base', currentBase + 1);
        setTimeout(refreshStatusBar, 80);
      }
      } finally {
        attributeMutationInFlight = false;
      }
    });

    // Số trị chiến đấu cố định dùng phiên bản mới, giao diện không hiển thị công tắc chuyển đổi.
    // ========== \u6280\u80FD\u7CFB\u7EDF\u6A21\u5F0F\u5207\u6362 ==========
    $panel.on('click', '.skill-mode-btn', async function (e) {
      e.stopPropagation();
      const nextMode = normalizeSkillSystemMode($(this).attr('data-skill-mode'));
      const currentData = fetchLatestMvuData();
      const currentMode = getSkillSystemMode(currentData);
      if (nextMode === currentMode) return;
      if (blockActionInBattle('Trong chiến đấu không được chuyển chế độ cổ điển/tổ hợp')) return;

      const nextMainSlots = nextMode === 'combo'
        ? buildComboActiveMainSlots(currentData)
        : {};
      const patches = [
        { op: 'add', path: '/\u7CFB\u7EDF\u914D\u7F6E/\u6280\u80FD\u7CFB\u7EDF\u6A21\u5F0F', value: nextMode },
        { op: 'replace', path: '/\u4EBA\u7269/\u4E3B\u52A8\u6280\u80FD\u69FD', value: {} }
      ];
      if (nextMode === 'combo' && Object.keys(nextMainSlots).length > 0) {
        patches.push({ op: 'add', path: '/\u4EBA\u7269/\u4E3B\u52A8\u6280\u80FD\u69FD', value: nextMainSlots });
      }

      const success = await applyMvuPatches(patches);
      if (!success) return;

      showToast('success', nextMode === 'combo' ? 'Đã chuyển sang chế độ kỹ năng tổ hợp' : 'Đã chuyển sang chế độ kỹ năng cổ điển');
      setTimeout(refreshStatusBar, 80);
    });

    $panel.on('click', '#combo-custom-btn', function (e) {
      e.stopPropagation();
      const data = fetchLatestMvuData();
      if (getSkillSystemMode(data) !== 'combo') return;
      const currentState = getComboEquipState(data);
      const nextCustom = !(currentState.custom === true);
      const message = nextCustom
        ? `
          <div style="text-align:left;line-height:1.6">
            <div style="font-weight:700;color:#b7791f;margin-bottom:8px;">Thông thường không cần bật “Tự định nghĩa chuyển nhóm”</div>
            <div style="margin-bottom:8px;">Sau khi bật, script tính toán phụ trợ sẽ ngừng tự động chuyển kỹ năng tổ hợp theo hồi chiêu kỹ năng.</div>
            <div style="margin-bottom:8px;">Chỉ nên bật khi bạn muốn tự thiết kế điều kiện chuyển nhóm và đã sẵn sàng tự viết quy tắc cập nhật biến.</div>
            <div style="margin-bottom:6px;">Giải thích enum:</div>
            <pre style="white-space:pre-wrap;background:rgba(45,52,54,0.06);padding:8px 10px;border-radius:8px;font-size:0.66rem;overflow:auto;">Nhóm cao cấp hiện tại:
alpha = nhóm thứ nhất (I)
beta = nhóm thứ hai (II)
gamma = nhóm thứ ba (III)

Ô hiển thị hiện tại:
advanced = hiển thị nhóm cao cấp hiện tại
ultimate = hiển thị nhóm chung kết</pre>
            <div style="margin-bottom:6px;">Khi cần chuyển sang nhóm thứ hai, ghi vào json_patch:</div>
            <pre style="white-space:pre-wrap;background:rgba(45,52,54,0.06);padding:8px 10px;border-radius:8px;font-size:0.66rem;overflow:auto;">## Yêu cầu cập nhật biến
Phải sửa trạng thái kỹ năng tổ hợp trong &lt;json_patch&gt; của &lt;update&gt;:
{ "op": "replace", "path": "/Cấu hình hệ thống/Trạng thái kỹ năng tổ hợp/Nhóm cao cấp hiện tại", "value": "beta" }
{ "op": "replace", "path": "/Cấu hình hệ thống/Trạng thái kỹ năng tổ hợp/Ô hiển thị hiện tại", "value": "advanced" }
(IMPORTANT: Các biến trên không hiển thị, bắt buộc cập nhật đúng yêu cầu!)</pre>
            <div style="margin-top:6px;">Khi cần chuyển sang nhóm chung kết, ghi vào json_patch:</div>
            <pre style="white-space:pre-wrap;background:rgba(45,52,54,0.06);padding:8px 10px;border-radius:8px;font-size:0.66rem;overflow:auto;">## Yêu cầu cập nhật biến
Phải sửa trạng thái kỹ năng tổ hợp trong &lt;json_patch&gt; của &lt;update&gt;:
{ "op": "replace", "path": "/Cấu hình hệ thống/Trạng thái kỹ năng tổ hợp/Ô hiển thị hiện tại", "value": "ultimate" }
(IMPORTANT: Các biến trên không hiển thị, bắt buộc cập nhật đúng yêu cầu!)</pre>
          </div>
        `
        : 'Xác nhận chuyển về “Tự động chuyển nhóm”? Sau khi chuyển về, script tính toán phụ trợ sẽ tiếp tục tự quản lý kỹ năng tổ hợp theo tình trạng kỹ năng vào hồi chiêu.';
      showPanelConfirm(message, async () => {
        const success = await applyMvuPatches([
          { op: 'add', path: '/\u7CFB\u7EDF\u914D\u7F6E/\u7EC4\u5408\u6280\u80FD\u72B6\u6001/custom', value: nextCustom }
        ]);
        if (!success) return;
        showToast('success', nextCustom ? 'Đã chuyển sang tự định nghĩa chuyển nhóm' : 'Đã chuyển sang tự động chuyển nhóm');
        setTimeout(refreshStatusBar, 80);
      });
    });

    $panel.on('click', '#combo-group-trigger', async function (e) {
      e.stopPropagation();
      const data = fetchLatestMvuData();
      if (getSkillSystemMode(data) !== 'combo') return;
      if (isInBattle()) {
        showToast('warning', 'Không thể tự chuyển nhóm kỹ năng cao cấp trong chiến đấu');
        return;
      }
      const currentState = getComboEquipState(data);
      const currentGroup = getComboDisplayGroupKey(currentState);
      const currentIndex = COMBO_ADVANCED_GROUP_ORDER.indexOf(currentGroup === 'ultimate' ? (currentState.\u5F53\u524D\u9AD8\u7EA7\u7EC4 || 'alpha') : currentGroup);
      const nextGroup = COMBO_ADVANCED_GROUP_ORDER[(currentIndex + 1) % COMBO_ADVANCED_GROUP_ORDER.length];
      const nextState = getComboEquipState(data, {
        \u5F53\u524D\u9AD8\u7EA7\u7EC4: nextGroup,
        \u5F53\u524D\u663E\u793A\u69FD: 'advanced'
      });
      const nextActiveSlots = buildComboActiveMainSlots(data, nextState);
      const currentActiveSlots = data?.\u4EBA\u7269?.\u4E3B\u52A8\u6280\u80FD\u69FD || {};
      const currentNames = Object.keys(currentActiveSlots);
      const nextNames = Object.keys(nextActiveSlots);
      const patches = [
        { op: 'add', path: '/\u7CFB\u7EDF\u914D\u7F6E/\u7EC4\u5408\u6280\u80FD\u72B6\u6001/\u5F53\u524D\u9AD8\u7EA7\u7EC4', value: nextState.\u5F53\u524D\u9AD8\u7EA7\u7EC4 },
        { op: 'add', path: '/\u7CFB\u7EDF\u914D\u7F6E/\u7EC4\u5408\u6280\u80FD\u72B6\u6001/\u5F53\u524D\u663E\u793A\u69FD', value: nextState.\u5F53\u524D\u663E\u793A\u69FD },
        { op: 'add', path: '/\u4EBA\u7269/\u4E3B\u52A8\u6280\u80FD\u69FD', value: nextActiveSlots }
      ];
      currentNames.forEach((skillName) => {
        if (nextNames.includes(skillName)) return;
            patches.push({ op: 'replace', path: `/\u4EBA\u7269/\u6280\u80FD\u6811/\u6280\u80FD\u5217\u8868/${encodeJsonPointerToken(skillName)}/\u662F\u5426\u88C5\u5907`, value: false });
      });
      nextNames.forEach((skillName) => {
            patches.push({ op: 'replace', path: `/\u4EBA\u7269/\u6280\u80FD\u6811/\u6280\u80FD\u5217\u8868/${encodeJsonPointerToken(skillName)}/\u662F\u5426\u88C5\u5907`, value: true });
      });
      const success = await applyMvuPatches(patches);
      if (!success) return;
      showToast('success', `Đã chuyển tới nhóm ${COMBO_GROUP_LABELS[nextGroup] || nextGroup}`);
      setTimeout(refreshStatusBar, 80);
    });

    // ========== \u91CD\u7F6E\u6280\u80FD\u70B9\u6309\u94AE\u4E8B\u4EF6 ==========
    $panel.on('click', '.sp-reset-new', function () {
      showPanelConfirm('Xác nhận đặt lại toàn bộ kỹ năng về cấp 1? SP đã dùng sẽ được hoàn trả.', async () => {
        const data = fetchLatestMvuData();
        const skillTree = data?.\u4EBA\u7269?.\u6280\u80FD\u6811;
        const charLevel = data?.\u4EBA\u7269?.\u7B49\u7EA7 || 1;

        if (!skillTree) {
          log.warn('Không tồn tại dữ liệu cây kỹ năng');
          return;
        }

        const result = resetAllSkills(skillTree, charLevel);
        if (result.success) {
          syncSkillSlots(skillTree, data?.\u4EBA\u7269, data);
          const saved = await updateMvuSkillTree(skillTree, data?.\u4EBA\u7269);
          if (!saved) {
            showToast('error', 'Lưu kỹ năng thất bại');
            return;
          }
          refreshStatusBar();
          log.info(`Đã đặt lại kỹ năng, hoàn trả ${result.refundedSP} SP`);
        } else {
          log.warn(`Đặt lại thất bại: ${result.msg}`);
          showToast('error', result.msg);
        }
      });
    });

    // ========== Nhập / xuất preset cây kỹ năng mở đầu ==========
    const blockHardcorePreset = () => {
      if (!isHardcoreMode(fetchLatestMvuData())) return false;
      showToast('error', 'Chế độ Chó Hoang không nhận preset mở đầu, vui lòng đổi bài trong 「Sổ Bài Định Mệnh」.');
      return true;
    };
    $panel.on('click', '.skill-preset-import-btn', function () {
      if (blockHardcorePreset()) return;
      $panel.find('.skill-preset-file-input').val('').trigger('click');
    });

    $panel.on('change', '.skill-preset-file-input', function (event) {
      if (blockHardcorePreset()) return;
      const file = event.target.files?.[0];
      if (!file) return;
      const reader = new FileReader();
      reader.onload = () => {
        try {
          if (blockHardcorePreset()) return;
          const imported = extractOpeningPresetSkillTree(JSON.parse(String(reader.result || '')));
          const mvuSkillTree = convertSkillTreeToMvuFormat(imported.skillTree, imported.className);
          if (!Object.keys(mvuSkillTree?.\u6280\u80FD\u5217\u8868 || {}).length) throw new Error('Cây kỹ năng sau chuyển đổi bị rỗng');
          const classText = imported.className ? `「${escapeFusionText(imported.className)}」` : 'preset này';
          showPanelConfirm(
            `<strong>Xác nhận ghi đè cây kỹ năng hiện tại?</strong><br><span style="color:#c0392b;">Sẽ nhập ${imported.skillCount} kỹ năng của ${classText}. Cấp kỹ năng, điểm SP đã phân bổ và các ô kỹ năng hiện tại sẽ bị thay thế và không thể hoàn tác.</span>`,
            async () => {
              try {
                if (blockHardcorePreset()) return;
                await applySkillTree(mvuSkillTree, { fromPreset: true });
                refreshStatusBar();
                showToast('success', 'Nhập cây kỹ năng thành công');
              } catch (error) {
                log.error('[Nhập preset cây kỹ năng] Ghi đè thất bại:', error);
                showToast('error', `Nhập thất bại: ${error.message}`);
              }
            }
          );
        } catch (error) {
          log.error('[Nhập preset cây kỹ năng] Phân tích tệp thất bại:', error);
          showToast('error', `Preset không hợp lệ: ${error.message}`);
        }
      };
      reader.onerror = () => showToast('error', 'Đọc tệp preset thất bại');
      reader.readAsText(file, 'utf-8');
    });

    $panel.on('click', '.skill-preset-export-btn', function () {
      try {
        const data = fetchLatestMvuData();
        if (!Object.keys(data?.\u4EBA\u7269?.\u6280\u80FD\u6811?.\u6280\u80FD\u5217\u8868 || {}).length) throw new Error('Hiện không có cây kỹ năng để xuất');
        const { exportData, discardedTraits } = buildOpeningPresetExport(data);
        const safeName = String(exportData.preset.name || 'Preset_nhan_vat').replace(/[\\/:*?"<>|]/g, '_');
        downloadJsonFile(exportData, `${safeName}_${new Date().toISOString().slice(0, 16).replace(/[T:]/g, '-')}.json`);
        showToast('success', discardedTraits > 0
          ? `Đã xuất preset, đã bỏ qua ${discardedTraits} đặc chất vượt hạn mức hoặc không tương thích`
          : 'Đã xuất preset mở đầu');
      } catch (error) {
        log.error('[Xuất preset cây kỹ năng] Thất bại:', error);
        showToast('error', `Xuất thất bại: ${error.message}`);
      }
    });

    // ========== \u6280\u80FD\u6811\u91CD\u65B0\u751F\u6210\u6309\u94AE\u4E8B\u4EF6 ==========
    // \u811A\u672C\u7EA7\u72B6\u6001 - \u5173\u95ED\u9762\u677F\u518D\u6253\u5F00\u65F6\u6062\u590D
    const regenState = {
      isGenerating: false,
      timerInterval: null,
      seconds: 0,
      formData: { className: '', combatStyle: '', weapon: '', classStyle: '', flavor: '', usePresetAndWorldbook: false },
      error: '',
      hasOpened: false  // \u662F\u5426\u66FE\u7ECF\u6253\u5F00\u8FC7（\u533A\u5206\u9996\u6B21\u6253\u5F00\u548C\u6062\u590D）
    };

    const renderRegenModeUI = (isBreakLimit, isGenerating = false) => {
      const { $ } = getCore();
      const $panel = $(`#${SCRIPT_ID}-panel`);
      $panel.find('#regen-use-preset-worldbook').prop('checked', !!isBreakLimit).prop('disabled', !!isGenerating);
      $panel.find('#regen-mode-name').text(isBreakLimit ? 'Chế độ phá giới hạn' : 'Chế độ tiêu chuẩn');

      const $hint = $panel.find('#regen-mode-hint');
      if (isBreakLimit) {
        $hint
          .removeClass('standard')
          .addClass('break-limit')
          .html('<i class="ri-alert-line"></i> Gửi kèm preset và worldbook có thể phá giới hạn, nhưng tỷ lệ sinh thành công sẽ giảm (preset/worldbook có thể gây nhiễu đầu ra JSON)');
      } else {
        $hint
          .removeClass('break-limit')
          .addClass('standard')
          .html('<i class="ri-shield-check-line"></i> Không kèm preset và worldbook, tỷ lệ sinh thành công cao hơn nhưng không thể phá giới hạn');
      }
    };

    // \u4ECE\u72B6\u6001\u6062\u590D\u5F39\u7A97UI
    const restoreRegenUI = () => {
      const { $ } = getCore();
      const $panel = $(`#${SCRIPT_ID}-panel`);
      $panel.find('#regen-class-name').val(regenState.formData.className);
      $panel.find('#regen-weapon').val(regenState.formData.weapon);
      $panel.find('#regen-class-style').val(regenState.formData.classStyle);
      $panel.find('#regen-flavor').val(regenState.formData.flavor);
      // \u6062\u590D\u6218\u6597\u98CE\u683C\u6807\u7B7E
      $panel.find('.regen-tag').removeClass('active');
      if (regenState.formData.combatStyle) {
        $panel.find(`.regen-tag[data-style="${regenState.formData.combatStyle}"]`).addClass('active');
      }
      renderRegenModeUI(!!regenState.formData.usePresetAndWorldbook, regenState.isGenerating);
      // \u6062\u590D\u751F\u6210\u4E2D\u72B6\u6001
      if (regenState.isGenerating) {
        $panel.find('#skill-regen-submit').prop('disabled', true).html('<i class="ri-loader-4-line regen-spin"></i> Đang sinh...');
        $panel.find('#regen-timer').show();
        $panel.find('#regen-timer-val').text(regenState.seconds);
      } else {
        $panel.find('#skill-regen-submit').prop('disabled', false).html('<i class="ri-magic-line"></i> Bắt đầu sinh');
        $panel.find('#regen-timer').hide();
      }
      // \u6062\u590D\u9519\u8BEF
      if (regenState.error) {
        $panel.find('#regen-error').text(regenState.error).show();
      } else {
        $panel.find('#regen-error').hide().text('');
      }
    };

    // \u4FDD\u5B58\u8868\u5355\u5230\u72B6\u6001
    const saveRegenForm = () => {
      const { $ } = getCore();
      const $panel = $(`#${SCRIPT_ID}-panel`);
      regenState.formData.className = $panel.find('#regen-class-name').val() || '';
      regenState.formData.combatStyle = $panel.find('.regen-tag.active').attr('data-style') || '';
      regenState.formData.weapon = $panel.find('#regen-weapon').val() || '';
      regenState.formData.classStyle = $panel.find('#regen-class-style').val() || '';
      regenState.formData.flavor = $panel.find('#regen-flavor').val() || '';
      regenState.formData.usePresetAndWorldbook = $panel.find('#regen-use-preset-worldbook').is(':checked');
    };

    // \u6253\u5F00\u5F39\u7A97
    $panel.on('click', '.skill-regen-btn', function () {
      // \u5982\u679C\u6709\u5F85\u786E\u8BA4\u7684\u9884\u89C8\u6570\u636E，\u76F4\u63A5\u91CD\u65B0\u6253\u5F00\u9884\u89C8\u9762\u677F
      if (pendingPreviewData) {
        $panel.find('#skill-preview-overlay').show();
        return;
      }
      const $overlay = $panel.find('#skill-regen-overlay');
      if (regenState.hasOpened) {
        // \u6062\u590D\u4E0A\u6B21\u72B6\u6001
        restoreRegenUI();
      } else {
        // \u9996\u6B21\u6253\u5F00，\u9884\u586B\u5F53\u524D\u804C\u4E1A\u540D
        const data = fetchLatestMvuData();
        const className = data?.\u4EBA\u7269?.\u804C\u4E1A || '';
        $panel.find('#regen-class-name').val(className);
        $panel.find('#regen-weapon').val('');
        $panel.find('#regen-class-style').val('');
        $panel.find('#regen-flavor').val('');
        $panel.find('.regen-tag').removeClass('active');
        regenState.formData.usePresetAndWorldbook = false;
        renderRegenModeUI(false, false);
        $panel.find('#regen-error').hide().text('');
        $panel.find('#regen-timer').hide();
        $panel.find('#skill-regen-submit').prop('disabled', false).html('<i class="ri-magic-line"></i> Bắt đầu sinh');
        regenState.hasOpened = true;
      }
      $overlay.show();
    });

    // \u5173\u95ED\u5F39\u7A97 - \u53EA\u9690\u85CF，\u4E0D\u4E2D\u65AD\u751F\u6210
    $panel.on('click', '#skill-regen-close', function () {
      saveRegenForm();
      $panel.find('#skill-regen-overlay').hide();
    });
    // \u70B9\u51FB\u906E\u7F69\u5173\u95ED
    $panel.on('click', '#skill-regen-overlay', function (e) {
      if ($(e.target).is('#skill-regen-overlay')) {
        saveRegenForm();
        $(this).hide();
      }
    });

    // \u6218\u6597\u98CE\u683C\u6807\u7B7E\u5207\u6362
    $panel.on('click', '.regen-tag', function () {
      const $this = $(this);
      $this.siblings().removeClass('active');
      if ($this.hasClass('active')) {
        $this.removeClass('active');
      } else {
        $this.addClass('active');
      }
    });

    $panel.on('change', '#regen-use-preset-worldbook', function () {
      const enabled = $(this).is(':checked');
      renderRegenModeUI(enabled, regenState.isGenerating);
      saveRegenForm();
    });

    // \u63D0\u4EA4\u751F\u6210
    // \u9884\u89C8\u72B6\u6001 - \u5B58\u50A8\u5F85\u786E\u8BA4\u7684\u6280\u80FD\u6811\u6570\u636E
    let pendingPreviewData = null;

    $panel.on('click', '#skill-regen-submit', async function () {
      const $btn = $(this);
      const className = $panel.find('#regen-class-name').val().trim();
      if (!className) {
        $panel.find('#regen-error').text('Vui lòng nhập tên nghề').show();
        regenState.error = 'Vui lòng nhập tên nghề';
        return;
      }

      const combatStyle = $panel.find('.regen-tag.active').attr('data-style') || '';
      const weapon = $panel.find('#regen-weapon').val().trim();
      const classStyle = $panel.find('#regen-class-style').val().trim();
      const flavor = $panel.find('#regen-flavor').val().trim();
      const usePresetAndWorldbook = $panel.find('#regen-use-preset-worldbook').is(':checked');

      // \u4FDD\u5B58\u8868\u5355
      saveRegenForm();

      $btn.prop('disabled', true).html('<i class="ri-loader-4-line regen-spin"></i> Đang sinh...');
      $panel.find('#regen-error').hide();
      renderRegenModeUI(usePresetAndWorldbook, true);
      regenState.error = '';
      regenState.isGenerating = true;
      regenState.seconds = 0;

      // \u542F\u52A8\u8BA1\u65F6\u5668
      $panel.find('#regen-timer').show();
      $panel.find('#regen-timer-val').text('0');
      if (regenState.timerInterval) clearInterval(regenState.timerInterval);
      regenState.timerInterval = setInterval(() => {
        regenState.seconds++;
        $(`#${SCRIPT_ID}-panel`).find('#regen-timer-val').text(regenState.seconds);
      }, 1000);
      _cleanupRefs.intervals.push(regenState.timerInterval);

      try {
        const result = await generateSkillTreePreview(className, combatStyle, weapon, classStyle, flavor, usePresetAndWorldbook);

        // \u751F\u6210\u6210\u529F - \u505C\u6B62\u8BA1\u65F6\u5668，\u663E\u793A\u9884\u89C8
        if (regenState.timerInterval) { clearInterval(regenState.timerInterval); regenState.timerInterval = null; }
        regenState.isGenerating = false;

        // \u6062\u590D\u6309\u94AE\u72B6\u6001
        $btn.prop('disabled', false).html('<i class="ri-magic-line"></i> Bắt đầu sinh');
        renderRegenModeUI(usePresetAndWorldbook, false);
        $panel.find('#regen-timer').hide();

        // \u9690\u85CF\u751F\u6210\u5F39\u7A97
        $panel.find('#skill-regen-overlay').hide();

        // \u5B58\u50A8\u9884\u89C8\u6570\u636E
        pendingPreviewData = result;

        // \u6E32\u67D3\u9884\u89C8\u9762\u677F
        renderSkillTreePreview(result.mvuSkillTree, 'skill-preview-tree');

        // \u663E\u793A\u9884\u89C8\u5F39\u7A97
        $panel.find('#skill-preview-overlay').show();

        log.info(`[Sinh lại cây kỹ năng] Bản xem trước đã sẵn sàng: ${className}`);
      } catch (e) {
        log.error('[Sinh lại cây kỹ năng] Thất bại:', e);
        regenState.error = `Sinh thất bại: ${e.message}`;
        regenState.isGenerating = false;
        if (regenState.timerInterval) { clearInterval(regenState.timerInterval); regenState.timerInterval = null; }
        const $p = $(`#${SCRIPT_ID}-panel`);
        $p.find('#regen-error').text(regenState.error).show();
        renderRegenModeUI(usePresetAndWorldbook, false);
        $p.find('#skill-regen-submit').prop('disabled', false).html('<i class="ri-magic-line"></i> Thử lại');
        $p.find('#regen-timer').hide();
      }
    });

    // ========== \u6280\u80FD\u6811\u9884\u89C8\u9762\u677F\u4E8B\u4EF6 ==========
    // \u786E\u8BA4\u66FF\u6362
    $panel.on('click', '#skill-preview-confirm', async function () {
      if (!pendingPreviewData) return;
      try {
        await applySkillTree(pendingPreviewData.mvuSkillTree);
        $panel.find('#skill-preview-overlay').hide();
        regenState.hasOpened = false;
        pendingPreviewData = null;
        showToast('success', `Đã thay cây kỹ năng của ${regenState.formData.className || 'nghề'}!`);
        refreshStatusBar();
        log.info('[Sinh lại cây kỹ năng] Xác nhận thay thế thành công');
      } catch (e) {
        log.error('[Sinh lại cây kỹ năng] Thay thế thất bại:', e);
        showToast('error', `Thay thế thất bại: ${e.message}`);
      }
    });

    // \u653E\u5F03
    $panel.on('click', '#skill-preview-cancel', function () {
      pendingPreviewData = null;
      $panel.find('#skill-preview-overlay').hide();
      showToast('info', 'Đã bỏ cây kỹ năng mới');
    });

    // \u5173\u95ED\u9884\u89C8 - \u53EA\u9690\u85CF，\u4FDD\u7559\u6570\u636E，\u4E0B\u6B21\u70B9\u6309\u94AE\u53EF\u91CD\u65B0\u6253\u5F00
    $panel.on('click', '#skill-preview-close', function () {
      $panel.find('#skill-preview-overlay').hide();
    });

    // \u70B9\u51FB\u906E\u7F69\u5173\u95ED\u9884\u89C8 - \u540C\u4E0A，\u4FDD\u7559\u6570\u636E
    $panel.on('click', '#skill-preview-overlay', function (e) {
      if ($(e.target).is('#skill-preview-overlay')) {
        $(this).hide();
      }
    });

    // \u91CD\u65B0\u751F\u6210 - \u4ECE\u9884\u89C8\u9762\u677F\u56DE\u5230\u751F\u6210\u5F39\u7A97
    $panel.on('click', '#skill-preview-regen', function () {
      pendingPreviewData = null;
      $panel.find('#skill-preview-overlay').hide();
      // \u91CD\u65B0\u6253\u5F00\u751F\u6210\u5F39\u7A97，\u6062\u590D\u4E4B\u524D\u7684\u8868\u5355
      restoreRegenUI();
      $panel.find('#skill-regen-overlay').show();
    });

    // ========== \u6280\u80FD\u70B9\u51FB\u4E8B\u4EF6 ==========
    $panel.on('click', '.skill-lock-btn', function (e) {
      e.preventDefault();
      e.stopPropagation();
      const $btn = $(this);
      const $node = $btn.closest('.skill-node');
      const skillName = $node.attr('data-skill');
      const nodeTier = $node.attr('data-skill-tier');
      if (!skillName) return;

      const data = fetchLatestMvuData();
      const className = data?.\u4EBA\u7269?.\u804C\u4E1A || '';
      const skillData = data?.\u4EBA\u7269?.\u6280\u80FD\u6811?.\u6280\u80FD\u5217\u8868?.[skillName];
      if (!className || !skillData) {
        showToast('error', 'Đọc dữ liệu kỹ năng thất bại, không thể khóa');
        return;
      }

      const normalizedTier = normalizeSkillTierKey(nodeTier || skillData.\u9636\u4F4D || '\u57FA\u7840');
      const nextLocked = !isSkillNodeLocked(className, normalizedTier, skillName);
      const ok = setSkillNodeLock(className, normalizedTier, skillData, nextLocked);
      if (!ok) {
        showToast('error', 'Lưu trạng thái khóa kỹ năng thất bại');
        return;
      }

      $btn.toggleClass('locked', nextLocked);
      $btn.attr('title', nextLocked ? 'Hủy khóa kỹ năng (lần sinh sau có thể thay thế)' : 'Khóa kỹ năng (lần sinh sau sẽ giữ lại)');
      $btn.find('i').attr('class', nextLocked ? 'ri-lock-fill' : 'ri-lock-unlock-line');
      $node.toggleClass('node-pinned', nextLocked);
      showToast('success', `${nextLocked ? 'Đã khóa' : 'Đã hủy khóa'} kỹ năng: ${skillName}`);
    });

    $panel.on('click', '.skill-node, .skill-slot.active', function () {
      const skillName = $(this).attr('data-skill');
      const data = fetchLatestMvuData();
      const skillData = getSkillDisplayData(data, skillName);
      if (!skillData) return;
      const slotMetaRaw = $(this).attr('data-slot-meta') || '';
      const popupData = slotMetaRaw ? { ...skillData, __comboSlotMetaRaw: slotMetaRaw } : skillData;
      showDetailPopup('skill', skillName, popupData);
    });

    $panel.on('click', '.skill-slot.empty[data-action="skill-pick"]', function (e) {
      e.stopPropagation();
      const slotMetaRaw = $(this).attr('data-slot-meta') || '';
      if (!slotMetaRaw) return;
      if (isInBattle()) {
        showToast('warning', 'Không thể thay kỹ năng trong chiến đấu');
        return;
      }
      showComboSkillPicker(slotMetaRaw, '');
    });

    // ========== \u88C5\u5907\u69FD\u4F4D\u70B9\u51FB\u4E8B\u4EF6 ==========
    // \u8F85\u52A9\u51FD\u6570：\u4ECE\u88C5\u5907\u5217\u8868\u4E2D\u6309\u90E8\u4F4D\u67E5\u627E\u88C5\u5907
    const findEquipBySlot = (\u88C5\u5907\u5217\u8868, slotName) => {
      return findEquippedItemBySlot(\u88C5\u5907\u5217\u8868, slotName);
    };

    // \u6B66\u5668\u69FD\u4F4D
    $panel.off('click.rpgEquip', '.pos-weapon').on('click.rpgEquip', '.pos-weapon', function () {
      const data = fetchLatestMvuData();
      const entry = findEquippedEntryBySlot(data?.\u4EBA\u7269?.\u88C5\u5907\u5217\u8868, '\u4E3B\u624B');
      const \u6B66\u5668 = entry?.[1];
      if (\u6B66\u5668 && \u6B66\u5668.\u540D\u79F0) {
        showEquippedPopup('weapon', '\u4E3B\u624B', \u6B66\u5668, entry[0]);
      }
    });

    // \u526F\u624B\u69FD\u4F4D（\u6B66\u5668/\u76FE\u724C）
    $panel.off('click.rpgEquip', '.pos-offhand').on('click.rpgEquip', '.pos-offhand', function () {
      const data = fetchLatestMvuData();
      const entry = findEquippedEntryBySlot(data?.\u4EBA\u7269?.\u88C5\u5907\u5217\u8868, '\u526F\u624B');
      const \u526F\u624B\u88C5\u5907 = entry?.[1];
      if (\u526F\u624B\u88C5\u5907 && \u526F\u624B\u88C5\u5907.\u540D\u79F0) {
        const meta = getEquippedPopupMeta(\u526F\u624B\u88C5\u5907) || { type: 'offhand', slotName: '\u526F\u624B' };
        showEquippedPopup(meta.type, meta.slotName || '\u526F\u624B', \u526F\u624B\u88C5\u5907, entry[0]);
      }
    });

    // \u9632\u5177\u69FD\u4F4D
    const armorSlotMap = {
      '.pos-shoulder': '\u62A4\u80A9',
      '.pos-top': '\u4E0A\u8863',
      '.pos-belt': '\u8170\u5E26',
      '.pos-bottom': '\u4E0B\u88C5',
      '.pos-shoes': '\u978B\u5B50'
    };
    Object.entries(armorSlotMap).forEach(([selector, slotName]) => {
      $panel.off('click.rpgEquip', selector).on('click.rpgEquip', selector, function () {
        const data = fetchLatestMvuData();
        const entry = findEquippedEntryBySlot(data?.\u4EBA\u7269?.\u88C5\u5907\u5217\u8868, slotName);
        const item = entry?.[1];
        if (item && item.\u540D\u79F0) {
          showEquippedPopup('armor', slotName, item, entry[0]);
        }
      });
    });

    // \u9996\u9970\u69FD\u4F4D
    const accSlotMap = {
      '.pos-neck': '\u9879\u94FE',
      '.pos-wrist': '\u624B\u956F',
      '.pos-ring': '\u6212\u6307'
    };
    Object.entries(accSlotMap).forEach(([selector, slotName]) => {
      $panel.off('click.rpgEquip', selector).on('click.rpgEquip', selector, function () {
        const data = fetchLatestMvuData();
        const entry = findEquippedEntryBySlot(data?.\u4EBA\u7269?.\u88C5\u5907\u5217\u8868, slotName);
        const item = entry?.[1];
        if (item && item.\u540D\u79F0) {
          showEquippedPopup('accessory', slotName, item, entry[0]);
        }
      });
    });

    $panel.off('click.rpgEquip', '.pos-special').on('click.rpgEquip', '.pos-special', function () {
      const data = fetchLatestMvuData();
      const entry = findEquippedEntryBySlot(data?.\u4EBA\u7269?.\u88C5\u5907\u5217\u8868, SPECIAL_EQUIP_SLOT);
      const item = entry?.[1];
      if (item && item.\u540D\u79F0) {
        showEquippedPopup('special', SPECIAL_EQUIP_SLOT, item, entry[0]);
      }
    });

    // ========== \u80CC\u5305\u9053\u5177\u70B9\u51FB\u4E8B\u4EF6 ==========
    $panel.on('click', '.inv-item:not(.equip-box-item):not(.warehouse-equipped-item)', function (e) {
      if ($(this).hasClass('batch-selectable')) return; // \u6279\u91CF\u6A21\u5F0F\u4E0B\u4E0D\u6253\u5F00\u8BE6\u60C5
      const $item = $(this);
      const itemName = $item.attr('data-item-name') || $item.attr('title')?.split(':')[0];
      if (!itemName) return; // \u8DF3\u8FC7\u7A7A\u683C\u5B50

      const data = fetchLatestMvuData();
      const \u9053\u5177 = data?.\u4EBA\u7269?.\u80CC\u5305?.\u9053\u5177 || {};
      const itemData = \u9053\u5177[itemName];
      if (itemData) {
        showDetailPopup('item', itemName, { ...itemData, \u540D\u79F0: itemName });
      }
    });

    // ========== \u88C5\u5907\u7BB1\u7269\u54C1\u70B9\u51FB\u4E8B\u4EF6 ==========
    $panel.on('click', '.inv-item.equip-box-item', function (e) {
      if ($(this).hasClass('batch-selectable')) return; // \u6279\u91CF\u6A21\u5F0F\u4E0B\u4E0D\u6253\u5F00\u8BE6\u60C5
      const $item = $(this);
      const equipKey = $item.attr('data-equip-key');
      if (!equipKey) return;

      const data = fetchLatestMvuData();
      const \u88C5\u5907\u5217\u8868 = data?.\u4EBA\u7269?.\u88C5\u5907\u5217\u8868 || {};
      const equipData = \u88C5\u5907\u5217\u8868[equipKey];
      if (equipData) {
        showEquipBoxPopup(equipKey, equipData);
      }
    });

    // ========== \u4ED3\u5E93\u4E2D\u5DF2\u7A7F\u6234\u88C5\u5907\u70B9\u51FB\u4E8B\u4EF6 ==========
    $panel.on('click', '.inv-item.warehouse-equipped-item', function () {
      if ($(this).hasClass('batch-selectable')) return;
      const equipKey = $(this).attr('data-equip-key');
      if (!equipKey) return;

      const data = fetchLatestMvuData();
      const \u88C5\u5907\u5217\u8868 = data?.\u4EBA\u7269?.\u88C5\u5907\u5217\u8868 || {};
      const equipData = \u88C5\u5907\u5217\u8868[equipKey];
      const popupMeta = getEquippedPopupMeta(equipData);
      if (equipData && popupMeta) {
        showEquippedPopup(popupMeta.type, popupMeta.slotName, equipData, equipKey);
      }
    });

    // ========== \u80CC\u5305\u6807\u7B7E\u9875\u5207\u6362\u4E8B\u4EF6 ==========
    $panel.on('click', '.inv-filter .filter-item', function () {
      const $this = $(this);
      const filter = $this.attr('data-filter');

      // \u5207\u6362active\u72B6\u6001
      $panel.find('.inv-filter .filter-item').removeClass('active');
      $this.addClass('active');

      // \u9000\u51FA\u6279\u91CF\u6A21\u5F0F
      $panel.find('.inv-container').removeClass('batch-mode').removeAttr('data-batch-action');
      $panel.find('#inv-batch-destroy-btn, #inv-batch-warehouse-btn').removeClass('active');

      // \u66F4\u65B0\u89C6\u56FE\u6807\u8BB0\u5E76\u5237\u65B0
      $panel.find('.inv-grid').attr('data-view', filter);
      refreshStatusBar();
    });

    // ========== \u6279\u91CF\u9500\u6BC1\u6A21\u5F0F\u5207\u6362 ==========
    $panel.on('click', '#inv-batch-destroy-btn', function () {
      const $container = $panel.find('.inv-container');
      const isActive = $container.hasClass('batch-mode') && $container.attr('data-batch-action') === 'destroy';
      if (isActive) {
        $container.removeClass('batch-mode').removeAttr('data-batch-action');
        $(this).removeClass('active');
      } else {
        $container.addClass('batch-mode').attr('data-batch-action', 'destroy');
        $panel.find('#inv-batch-warehouse-btn').removeClass('active');
        $(this).addClass('active');
      }
      refreshStatusBar();
    });

    // ========== \u6279\u91CF\u4ED3\u5E93\u6A21\u5F0F\u5207\u6362 ==========
    $panel.on('click', '#inv-batch-warehouse-btn', function () {
      const $container = $panel.find('.inv-container');
      const isActive = $container.hasClass('batch-mode') && $container.attr('data-batch-action') === 'warehouse';
      if (isActive) {
        $container.removeClass('batch-mode').removeAttr('data-batch-action');
        $(this).removeClass('active');
      } else {
        $container.addClass('batch-mode').attr('data-batch-action', 'warehouse');
        $panel.find('#inv-batch-destroy-btn').removeClass('active');
        $(this).addClass('active');
      }
      refreshStatusBar();
    });

    // \u6279\u91CF\u9009\u4E2D - \u70B9\u51FB\u5361\u7247\u5207\u6362\u52FE\u9009
    $panel.on('click', '.inv-item.batch-selectable', function (e) {
      if ($(e.target).is('input[type="checkbox"]')) return;
      const $check = $(this).find('.batch-check');
      $check.prop('checked', !$check.prop('checked'));
    });

    // \u5168\u9009/\u53D6\u6D88\u5168\u9009
    $panel.on('change', '.batch-check-all', function () {
      const checked = $(this).prop('checked');
      $panel.find('.batch-check').prop('checked', checked);
    });

    // \u6279\u91CF\u9500\u6BC1\u786E\u8BA4
    $panel.on('click', '.batch-destroy-confirm', function () {
      const $checks = $panel.find('.batch-check:checked');
      if ($checks.length === 0) {
        showToast('warning', 'Hãy chọn vật phẩm cần hủy trước');
        return;
      }

      const items = [];
      const equips = [];
      $checks.each(function () {
        const type = $(this).attr('data-batch-type');
        const key = $(this).attr('data-batch-key');
        if (type === 'item') items.push(key);
        else if (type === 'equip') equips.push(key);
      });

      const countText = [];
      if (items.length > 0) countText.push(`${items.length} vật phẩm`);
      if (equips.length > 0) countText.push(`${equips.length} trang bị`);

      showPanelConfirm(`Xác nhận hủy ${countText.join(' và ')}? Thao tác này không thể hoàn tác.`, async () => {
        const patches = [];

        // \u5220\u9664\u9053\u5177
        items.forEach(name => {
          patches.push({ op: 'remove', path: `/\u4EBA\u7269/\u80CC\u5305/\u9053\u5177/${encodeJsonPointerToken(name)}` });
        });

        // \u5220\u9664\u88C5\u5907\u7BB1\u4E2D\u7684\u88C5\u5907
        equips.forEach(key => {
          patches.push({ op: 'remove', path: `/\u4EBA\u7269/\u88C5\u5907\u5217\u8868/${encodeJsonPointerToken(key)}` });
        });

        const success = await applyMvuPatches(patches);
        if (success) {
          showToast('success', `Đã hủy ${countText.join(' và ')}`);
          // \u9000\u51FA\u6279\u91CF\u6A21\u5F0F
          $panel.find('.inv-container').removeClass('batch-mode').removeAttr('data-batch-action');
          $panel.find('#inv-batch-destroy-btn, #inv-batch-warehouse-btn').removeClass('active');
          setTimeout(refreshStatusBar, 100);
        }
      });
    });

    // \u6279\u91CF\u79FB\u5165/\u79FB\u51FA\u4ED3\u5E93\u786E\u8BA4
    $panel.on('click', '.batch-warehouse-confirm', function () {
      const currentView = $panel.find('.inv-grid').attr('data-view') || 'items';
      const isRemove = currentView === 'warehouse';
      const $checks = $panel.find('.batch-check:checked');
      if ($checks.length === 0) {
        showToast('warning', isRemove ? 'Hãy chọn vật phẩm cần chuyển khỏi kho trước' : 'Hãy chọn vật phẩm cần chuyển vào kho trước');
        return;
      }

      const items = [];
      const equips = [];
      $checks.each(function () {
        const type = $(this).attr('data-batch-type');
        const key = $(this).attr('data-batch-key');
        if (type === 'item') items.push(key);
        else if (type === 'equip') equips.push(key);
      });

      const countText = [];
      if (items.length > 0) countText.push(`${items.length} vật phẩm`);
      if (equips.length > 0) countText.push(`${equips.length} trang bị`);
      const actionText = isRemove ? 'chuyển khỏi kho' : 'chuyển vào kho';

      showPanelConfirm(`Xác nhận ${actionText} ${countText.join(' và ')}?`, async () => {
        const data = fetchLatestMvuData();
        const currentConfig = _.cloneDeep(data?.\u7CFB\u7EDF\u914D\u7F6E?.\u7B80\u8BE6\u663E\u793A || {});
        const currentPaths = Array.from(new Set(getWarehousePathList(data)));
        const selectedPaths = [
          ...items.map(buildWarehouseItemPath),
          ...equips.map(buildWarehouseEquipPath)
        ];
        const selectedPathSet = new Set(selectedPaths);
        let nextPaths = currentPaths.filter(path => !selectedPathSet.has(path));

        if (!isRemove) {
          nextPaths = [...currentPaths];
          selectedPaths.forEach((path) => {
            if (!nextPaths.includes(path)) nextPaths.push(path);
          });
        }

        const success = await applyMvuPatches([{
          op: 'add',
          path: '/\u7CFB\u7EDF\u914D\u7F6E/\u7B80\u8BE6\u663E\u793A',
          value: {
            ...currentConfig,
            \u7B80\u8981\u663E\u793A\u8DEF\u5F84: nextPaths
          }
        }]);

        if (success) {
          showToast('success', `Đã ${actionText} ${countText.join(' và ')}`);
          $panel.find('.inv-container').removeClass('batch-mode').removeAttr('data-batch-action');
          $panel.find('#inv-batch-destroy-btn, #inv-batch-warehouse-btn').removeClass('active');
          setTimeout(refreshStatusBar, 100);
        }
      });
    });

    $panel.on('click', '.batch-warehouse-hint', function () {
      showToast(
        'warning',
        'Vật phẩm trong kho sẽ bị ẩn với AI để tiết kiệm TOKEN; khi cần dùng, hãy chuyển vật phẩm khỏi kho trước.',
        4800
      );
    });

    // ========== \u4EFB\u52A1\u5220\u9664\u4E8B\u4EF6 ==========
    $panel.on('click', '.quest-delete-btn', function (e) {
      e.stopPropagation();
      const questName = $(this).attr('data-quest');
      if (!questName) return;

      showPanelConfirm(`Xác nhận xóa nhiệm vụ「${questName}」?`, async () => {
        const patches = [{ op: 'remove', path: `/\u4EFB\u52A1\u5217\u8868/${encodeJsonPointerToken(questName)}` }];
        const success = await applyMvuPatches(patches);
        if (success) {
          showToast('success', `Đã xóa nhiệm vụ: ${questName}`);
          setTimeout(refreshStatusBar, 100);
        }
      });
    });

    // ========== \u72B6\u6001\u6548\u679C\u70B9\u51FB\u4E8B\u4EF6 ==========
    $panel.on('click', '.buff-icon-item', function () {
      const $buff = $(this);
      const buffName = $buff.find('.buff-tooltip-name').text();
      if (!buffName) return;

      const data = fetchLatestMvuData();
      const \u72B6\u6001\u6548\u679C = data?.\u4EBA\u7269?.\u72B6\u6001\u6548\u679C || {};
      const buffData = \u72B6\u6001\u6548\u679C[buffName];
      if (buffData) {
        showDetailPopup('status', buffName, buffData);
      }
    });

    // ========== \u79CD\u65CF\u68CB\u5B50\u6536\u85CF\u70B9\u51FB\u4E8B\u4EF6 ==========
    $panel.on('click', '.collection-badge', function () {
      const data = fetchLatestMvuData();
      if (shouldHideRaceChessForWorldView(data)) return;
      const \u79CD\u65CF\u68CB\u5B50\u6536\u85CF = data?.\u79CD\u65CF\u68CB\u5B50\u6536\u85CF || {};
      showRaceChessPopup(\u79CD\u65CF\u68CB\u5B50\u6536\u85CF);
    });

    // ========== \u672B\u65E5\u65F6\u949F\u70B9\u51FB\u4E8B\u4EF6（\u5927\u660E\u5FD7\u5F02） ==========
    $panel.on('click', '.doom-clock-badge', function () {
      const data = fetchLatestMvuData();
      if (!isDaMingWorldView(data)) return;
      showDoomClockPopup(data);
    });

    // ========== \u526F\u672C\u884C\u52A8\u5377\u8F74\u70B9\u51FB\u4E8B\u4EF6（\u5C60\u9F99\u4E0E\u90FD\u5E02\u65E5\u5E38） ==========
    $panel.on('click', '.scenario-scroll-badge', function () {
      const data = fetchLatestMvuData();
      if (!isScenarioLedgerWorldView(data)) return;
      showScenarioLedgerPopup(data);
    });

    // Thẻ đặc chất mặc định chỉ hiện tên, bấm hoặc nhấn Enter/Space để mở chi tiết.
    $panel.on('click', '.trait-card-v2', function (e) {
      if ($(e.target).closest('button,a').length) return;
      const $card = $(this);
      const expanded = !$card.hasClass('trait-expanded');
      $card.toggleClass('trait-expanded', expanded).toggleClass('trait-collapsed', !expanded);
      $card.attr('aria-expanded', expanded ? 'true' : 'false');
    });
    $panel.on('keydown', '.trait-card-v2', function (e) {
      if (e.key !== 'Enter' && e.key !== ' ') return;
      e.preventDefault();
      $(this).trigger('click');
    });

    $panel.on('click', '#traits-page-wild-btn', e => {
      e.stopPropagation();
      showWildShop();
    });

    // ========== \u7279\u8D28\u5546\u5E97\u70B9\u51FB\u4E8B\u4EF6 ==========
    $panel.on('click', '.trait-shop-btn, #traits-page-shop-btn', function (e) {
      e.stopPropagation();
      showTraitShopPopup();
    });

    // ========== \u88C5\u5907\u5546\u5E97\u70B9\u51FB\u4E8B\u4EF6 ==========
    $panel.on('click', '.equip-shop-btn, #traits-page-equip-shop-btn', function (e) {
      e.stopPropagation();
      showEquipmentShopPopup();
    });

    // ========== AC\u62A4\u7532\u7B49\u7EA7\u70B9\u51FB\u4E8B\u4EF6 ==========
    $panel.on('click', '.armor-block', function (e) {
      e.stopPropagation();
      const $tooltip = $(this).find('.ac-tooltip');
      $tooltip.toggleClass('show');

      // 5\u79D2\u540E\u81EA\u52A8\u9690\u85CF
      if ($tooltip.hasClass('show')) {
        setTimeout(() => {
          $tooltip.removeClass('show');
        }, 5000);
      }
    });

    // ========== \u653B\u51FB\u6B21\u6570\u6210\u957F\u63D0\u793A ==========
    $panel.on('click', '.attack-count-info-trigger', function (e) {
      e.preventDefault();
      e.stopPropagation();

      const $trigger = $(this);
      const $tooltip = $trigger.closest('.attack-count-card').find('.attack-count-tooltip');
      const shouldShow = !$tooltip.hasClass('show');
      const previousTimer = $trigger.data('hideTimer');
      if (previousTimer) clearTimeout(previousTimer);

      $panel.find('.attack-count-tooltip').removeClass('show');
      $panel.find('.attack-count-info-trigger').attr('aria-expanded', 'false');

      if (shouldShow) {
        $tooltip.addClass('show');
        $trigger.attr('aria-expanded', 'true');
        const hideTimer = setTimeout(() => {
          $tooltip.removeClass('show');
          $trigger.attr('aria-expanded', 'false');
        }, 5000);
        $trigger.data('hideTimer', hideTimer);
      }
    });

    // \u70B9\u51FB\u5176\u4ED6\u5730\u65B9\u5173\u95ED\u5C5E\u6027\u63D0\u793A
    $panel.on('click', function (e) {
      if (!$(e.target).closest('.armor-block').length) {
        $panel.find('.ac-tooltip').removeClass('show');
      }
      $panel.find('.attack-count-tooltip').removeClass('show');
      $panel.find('.attack-count-info-trigger').attr('aria-expanded', 'false');
    });

    // \u9762\u677F\u6253\u5F00\u65F6\u5237\u65B0\u6570\u636E（\u5E26\u9632\u91CD\u590D\u5305\u88C5\u5B88\u536B）
    if (!_cleanupRefs.setStateWrapped) {
      _cleanupRefs.setStateWrapped = true;
      const originalSetState = state.setState;
      state.setState = (newState) => {
        originalSetState(newState);
        if (newState === "expanded") {
          // \u9762\u677F\u6253\u5F00\u65F6\u68C0\u67E5\u6837\u5F0F\u5143\u7D20\u662F\u5426\u8FD8\u5B58\u5728，\u4E22\u5931\u5219\u91CD\u65B0\u6CE8\u5165
          if (!$(`#${SCRIPT_ID}-styles`).length) {
            log.warn('Phần tử style bị mất, tiêm lại');
            injectStyles();
          }
          refreshStatusBar();
          // \u6253\u5F00\u77AC\u95F4\u518D\u8865\u5237\u4E00\u6B21，\u964D\u4F4E\u4E0E\u4E0A\u6E38\u5199\u5165\u65F6\u5E8F\u7ADE\u4E89\u5BFC\u81F4\u7684\u65E7\u5E27\u6982\u7387
          setTimeout(() => { if (!disposed) refreshStatusBar(); }, 120);
        }
      };
    }

    // \u517C\u5BB9\u5916\u90E8\u811A\u672C\u76F4\u63A5\u5207 class \u6253\u5F00\u9762\u677F（\u4F8B\u5982\u5E95\u90E8\u72B6\u6001\u680F\u5FEB\u6377\u6309\u94AE）
    // \u8FD9\u7C7B\u8DEF\u5F84\u4F1A\u7ED5\u8FC7 state.setState，\u5BFC\u81F4\u4E0D\u89E6\u53D1\u6253\u5F00\u65F6\u5237\u65B0。
    try {
      const panelEl = $panel[0];
      if (panelEl && typeof MutationObserver !== 'undefined') {
        let lastVisible = panelEl.classList.contains('visible');
        const panelObserver = new MutationObserver(() => {
          const isVisible = panelEl.classList.contains('visible');
          if (isVisible !== lastVisible) {
            lastVisible = isVisible;
            state.current = isVisible ? "expanded" : "collapsed";
            if (isVisible) {
              syncPanelTheme();
              // \u9762\u677F\u6253\u5F00\u65F6\u68C0\u67E5\u6837\u5F0F\u5143\u7D20\u662F\u5426\u8FD8\u5B58\u5728，\u4E22\u5931\u5219\u91CD\u65B0\u6CE8\u5165
              if (!$(`#${SCRIPT_ID}-styles`).length) {
                log.warn('Phần tử style bị mất, tiêm lại');
                injectStyles();
              }
              loadHeaderBackground();
              refreshStatusBar();
              setTimeout(() => { if (!disposed) refreshStatusBar(); }, 120);
            }
          }
        });
        panelObserver.observe(panelEl, { attributes: true, attributeFilter: ['class'] });
        _cleanupRefs.observers.push(panelObserver);
      }
    } catch (e) { log.warn('Đăng ký listener hiển thị bảng thất bại:', e); }

    // \u521D\u59CB\u52A0\u8F7D\u6570\u636E（\u8F6E\u8BE2\u91CD\u8BD5，\u786E\u4FDDMVU\u6570\u636E\u5C31\u7EEA\u540E\u7ACB\u5373\u6E32\u67D3）
    let initRetries = 0;
    const maxInitRetries = 15; // \u6700\u591A\u91CD\u8BD515\u6B21，\u8986\u76D6\u7EA68\u79D2
    const tryInitialLoad = () => {
      if (disposed) return;
      refreshStatusBar();
      const data = fetchLatestMvuData();
      const hasData = data?.\u4EBA\u7269 && Object.keys(data.\u4EBA\u7269).length > 0;
      if (!hasData && initRetries < maxInitRetries) {
        initRetries++;
        setTimeout(tryInitialLoad, 300 + initRetries * 100);
      }
    };
    setTimeout(tryInitialLoad, 500);

    // \u76D1\u542CMVU\u6570\u636E\u66F4\u65B0\u4E8B\u4EF6（\u4E0E\u5E95\u90E8\u72B6\u6001\u680F\u4E00\u81F4）
    try {
      const win = getCore().window;
      if (win.eventSource?.on) {
        const _mvuHandler = () => { refreshStatusBar(); };
        win.eventSource.on('mvu_data_updated', _mvuHandler);
        // \u5B58\u50A8\u53D6\u6D88\u6CE8\u518C\u51FD\u6570\u4F9B cleanup \u4F7F\u7528
        _cleanupRefs.eventSourceOff = () => {
          try { if (win.eventSource?.off) win.eventSource.off('mvu_data_updated', _mvuHandler); } catch (e) { }
        };
        log.info('Đã đăng ký listener sự kiện mvu_data_updated');
      }
      if (typeof win.addEventListener === 'function') {
        const bridgeReadyHandler = () => {
          refreshStatusBar();
          setTimeout(refreshStatusBar, 80);
        };
        win.addEventListener('card36:mvu-bridge-ready', bridgeReadyHandler);
        _cleanupRefs.docEvents.push({
          target: win,
          event: 'card36:mvu-bridge-ready',
          handler: bridgeReadyHandler,
          options: undefined
        });
      }
    } catch (e) { log.warn('Đăng ký listener sự kiện MVU thất bại:', e); }

    // JS\u9A71\u52A8\u7684SVG\u63CF\u8FB9\u52A8\u753B（\u7ED5\u8FC7CSS\u8986\u76D6\u95EE\u9898）
    const startStrokeAnimation = () => {
      const { window: win } = getCore();
      const doc = win.document || document;
      const layer1 = doc.getElementById(`${SCRIPT_ID}-layer1`);
      const layer2 = doc.getElementById(`${SCRIPT_ID}-layer2`);
      log.debug("Tìm phần tử hoạt ảnh:", layer1 ? "layer1 tồn tại" : "layer1 không tồn tại", layer2 ? "layer2 tồn tại" : "layer2 không tồn tại");
      if (!layer1 || !layer2) {
        log.error("Không tìm thấy phần tử lớp hoạt ảnh, thử lại sau 100ms");
        setTimeout(startStrokeAnimation, 100);
        return;
      }

      let offset1 = 0;
      let offset2 = 500;
      const animId = setInterval(() => {
        offset1 = (offset1 + 2) % 500;
        offset2 = (offset2 - 2 + 500) % 500;
        layer1.style.setProperty('stroke-dashoffset', offset1, 'important');
        layer2.style.setProperty('stroke-dashoffset', offset2, 'important');
      }, 16);
      _cleanupRefs.intervals.push(animId);
      log.info("Hoạt ảnh viền đã khởi động");
    };
    setTimeout(startStrokeAnimation, 100);

    // \u5185\u8054 SVG \u56FE\u6807\u7CFB\u7EDF\u5DF2\u5C31\u7EEA，\u65E0\u9700\u52A0\u8F7D\u5916\u90E8\u5B57\u4F53
    log.info("Hệ thống biểu tượng SVG đã sẵn sàng");

    log.info("Khởi tạo hoàn tất");

    // \u6807\u8BB0\u5168\u5C40\u53D8\u91CF\u4F9B\u4F9D\u8D56\u68C0\u6D4B（\u6302\u5230\u7236\u7A97\u53E3，\u8DE8iframe\u53EF\u89C1）
    try { (window.parent || window).__\u72B6\u6001\u680F_loaded__ = true; } catch (e) { window.__\u72B6\u6001\u680F_loaded__ = true; }

    // Gắn API vào cửa sổ cha để thanh đáy gọi được, đồng thời vẫn giữ trên window hiện tại.
    for (const suffix of ["_cleanup", "_showPopup", "_SkillIcons", "_GameIcons", "_fetchData", "_refresh", "_setTheme", "_setAppearance", "_setState", "_openTab"]) {
      const key = SCRIPT_ID + suffix;
      hostApi.set(key, window[key]);
      if (mountedWindow) mountedWindow[key] = window[key];
    }

    showScriptLoadNotice("success", "[Thanh trạng thái ngoài] Script đã tải");
  };

  // \u542F\u52A8
  const runInit = () => {
    try {
      init();
    } catch (error) {
      log.error("Khởi tạo thanh trạng thái RPG thất bại:", error);
      showScriptLoadNotice("error", `Tải thanh trạng thái RPG thất bại: ${error?.message || error}`);
    }
  };
  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", runInit);
  } else {
    runInit();
  }

  // \u5378\u8F7D\u65F6\u6E05\u7406（\u548C\u4EFF\u624B\u673A.js\u4E00\u6837）
  const { $ } = getCore();
  if ($) {
    $(window).on('unload', () => {
      cleanup();
    });
  }
})();

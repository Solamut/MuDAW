// SPDX-License-Identifier: AGPL-3.0-only
// 介面語系表。鍵就是程式裡的繁體中文原文。
// 要加一種語言：langs 加一列、每列 rows 尾端加一格，check.cpp 會抓出漏翻和缺字。
// 宿主看到的參數名稱維持原文，Cover Cooker 靠它比對參數。
#pragma once
#include "collage.h"
#include <map>
namespace magnetlang {
using namespace juce;
struct Lang { const char *code, *chip, *name, *font, *title; };
inline constexpr Lang langs[] = {{"zh-TW", "繁", "繁體中文", "Microsoft JhengHei", "PMingLiU"},
                                 {"en", "EN", "English", "Microsoft JhengHei", "Georgia"}};
inline constexpr int count = int(std::size(langs));
struct Row { const char *key; const char *text[count - 1]; };
inline constexpr Row rows[] = {
    // 標題與關於
    {"自動修音", {"Live Pitch"}},
    {"蘇白", {"Subaiyaya"}},
    {"ScissorSound    /    蘇白", {"ScissorSound  /  Subaiyaya"}},
    {"介面插畫   /   蘇白    ·    CC BY 4.0", {"Artwork  /  Subaiyaya  ·  CC BY 4.0"}},
    {"把走音吸回來", {"Snap it in tune"}},
    {"先選調性，再調修音速度", {"Pick a key, then set the speed"}},
    {"點任意處關閉", {"Click anywhere to close"}},
    {"點圖示查看關於", {"Click the magnet for credits"}},
    {"關於", {"About"}},
    {"關閉關於", {"Close about"}},
    {"語言", {"Language"}},
    {"全螢幕，Esc 離開", {"Full screen, Esc to leave"}},
    {"正在全螢幕顯示，點這裡收回來", {"Showing full screen. Click to bring it back"}},
    // 音準區
    {"唱到", {"You sing"}},
    {"吸到", {"Snaps to"}},
    {"修正 ", {"Moved "}},
    {" 音分", {" cents"}},
    {"延遲  10 ms", {"Latency  10 ms"}},
    {"輸入  ", {"In  "}},
    {"輸出  ", {"Out  "}},
    {"先唱一句，看看磁鐵吸到哪個音", {"Sing a line and watch where it snaps"}},
    // 旋鈕
    {"修音速度", {"Tune Speed"}},
    {"滑音彈性", {"Elastic"}},
    {"長音穩定", {"Sustain"}},
    {"移調", {"Pitch"}},
    {"共振峰", {"Formant"}},
    {"混合", {"Mix"}},
    {"移調混合", {"Mix"}},
    {"半音", {"st"}},
    {"ms", {"ms"}},
    {"%", {"%"}},
    {"開", {"On"}},
    {"關", {"Off"}},
    {"處理後", {"Tuned"}},
    {"原音", {"Original"}},
    {"，Shift 細調，雙擊還原", {", Shift for fine steps, double-click to reset"}},
    {"輸入數值", {"Type a value"}},
    {"回預設值", {"Reset to default"}},
    {"複製", {"Copy"}},
    {"貼上", {"Paste"}},
    // 底列
    {"調性", {"Key"}},
    {"音階", {"Scale"}},
    {"預設組合", {"Preset"}},
    {"自訂", {"Custom"}},
    {"大調", {"Major"}},
    {"半音階", {"Chromatic"}},
    {"自然小調", {"Natural minor"}},
    {"和聲小調", {"Harmonic minor"}},
    {"旋律小調", {"Melodic minor"}},
    {"大調五聲", {"Major penta."}},
    {"小調五聲", {"Minor penta."}},
    {"多利安", {"Dorian"}},
    {"藍調", {"Blues"}},
    {"自然翻唱", {"Natural cover"}},
    {"直播穩穩唱", {"Steady live"}},
    {"抒情保留抖音", {"Keep vibrato"}},
    {"電音硬修", {"Robot voice"}},
    {"低八度疊唱", {"Octave below"}},
    // 滑過說明
    {"越小吸得越快，0 就是電音感，越大越自然", {"Lower snaps faster. 0 is the robot sound, higher is natural"}},
    {"越大越保留滑音和轉音，越小越貼著音準", {"Higher keeps slides and runs, lower sticks to the note"}},
    {"長音要多穩，越大抖音越少", {"How steady long notes are. Higher means less vibrato"}},
    {"整體升高或降低幾個半音，12 是一個八度", {"Moves the voice up or down. 12 is one octave"}},
    {"改聲音粗細，往左厚、往右細，音高不變", {"Left is deeper, right is thinner. The note stays put"}},
    {"移調聲要放多少，拉低就像多疊一軌", {"How much shifted voice. Lower sounds like a layered take"}},
    {"移調、共振峰、混合的總開關", {"Main switch for Pitch, Formant and Mix"}},
    {"點琴鍵選要用的音，劃掉的音不會被吸過去", {"Click keys to choose notes. Crossed-out notes are skipped"}},
    {"歌的主音，不確定就先把音階選成半音階", {"The song's home note. Not sure? Set Scale to Chromatic"}},
    {"只吸到這個音階裡的音，選對了最不容易吸錯", {"Only snaps to notes in this scale. The right one avoids mistakes"}},
    {"選最像你的用法，調性和琴鍵不會被改掉", {"Pick what sounds like you. Key and notes stay as they are"}},
    {"按一下比較原音和修好的聲音", {"Click to compare the original with the tuned voice"}},
};
inline std::atomic<int> current{0};
// 語言和視窗大小是使用者偏好，不寫進工程，存檔格式與 1.0.0 完全相同。
inline File &prefs() {
    static File file =
        File::getSpecialLocation(File::userApplicationDataDirectory).getChildFile("ScissorSound/ui.settings");
    return file;
}
inline std::unique_ptr<PropertiesFile> open() {
    PropertiesFile::Options o;
    o.millisecondsBeforeSaving = -1;
    return std::make_unique<PropertiesFile>(prefs(), o);
}
// 中文一律用繁體，其他語言用英文。
inline int match(const String &code) { return code.startsWithIgnoreCase("zh") ? 0 : 1; }
inline String lookup(const String &key) {
    const int lang = current;
    if (!lang)
        return key;
    static const std::map<String, const Row *> table = [] {
        std::map<String, const Row *> t;
        for (auto &row : rows)
            t[String::fromUTF8(row.key)] = &row;
        return t;
    }();
    auto it = table.find(key);
    return it == table.end() ? key : String::fromUTF8(it->second->text[lang - 1]);
}
inline void use(int i) {
    current = jlimit(0, count - 1, i);
    ctart::uiFont = langs[current].font;
    ctart::titleFont = langs[current].title;
}
// 宿主可用環境變數指定（給 Cover Cooker 用），其次是使用者選過的，最後看系統語言。
inline void init() {
    ctart::lookup = lookup;
    auto code = SystemStats::getEnvironmentVariable("SCISSORSOUND_LANG", {});
    if (code.isEmpty() && prefs().existsAsFile())
        code = open()->getValue("language");
    use(match(code.isEmpty() ? SystemStats::getDisplayLanguage() : code));
}
inline void choose(int i) {
    use(i);
    auto file = open();
    file->setValue("language", langs[current].code);
    file->save();
}
} // namespace magnetlang

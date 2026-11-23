# 拆開／裝回 app HTML 內嵌的頁面文件。
#
# app 是單一 HTML：四個頁面各自以 JSON 字串存在
#   <script id="layout-document" | "simulator-document" | "space-document" | "panel-document" type="application/json">
# 裡面的 "<" 一律寫成 <，其餘非 ASCII 字元保留原樣。
#
# 用法：
#   python tools/pack.py unpack app/xxx.html simulator  work/simulator.html   # 拆出來編輯
#   python tools/pack.py pack   app/xxx.html simulator  work/simulator.html   # 裝回去
#   python tools/pack.py check  app/xxx.html                                  # 確認四頁都能無損往返
import json, re, sys

LT, ESC = chr(60), chr(92) + 'u003c'


def encode(text):
    return json.dumps(text, ensure_ascii=False).replace(LT, ESC)


def locate(html, view):
    pattern = re.compile(r'(<script id="' + re.escape(view) + r'-document" type="application/json">)(.*?)(</script>)', re.S)
    match = pattern.search(html)
    if not match:
        sys.exit('找不到 ' + view + '-document')
    return match


def main():
    mode, path = sys.argv[1], sys.argv[2]
    html = open(path, encoding='utf-8', newline='').read()
    if mode == 'check':
        for view in re.findall(r'<script id="([a-z]+)-document" type="application/json">', html):
            raw = locate(html, view).group(2)
            print(view, '往返無損' if encode(json.loads(raw)) == raw else '往返有差異！')
        return
    view, work = sys.argv[3], sys.argv[4]
    match = locate(html, view)
    if mode == 'unpack':
        open(work, 'w', encoding='utf-8', newline='').write(json.loads(match.group(2)))
        print('已拆出', view, '→', work)
    elif mode == 'pack':
        text = open(work, encoding='utf-8', newline='').read()
        html = html[:match.start(2)] + encode(text) + html[match.end(2):]
        open(path, 'w', encoding='utf-8', newline='').write(html)
        print('已裝回', view)
    else:
        sys.exit('mode 只能是 unpack / pack / check')


main()

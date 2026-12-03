import os,sys,glob,re
from androguard.core.dex import DEX
from androguard.core.analysis.analysis import Analysis
from androguard.decompiler.decompiler import DecompilerDAD
from loguru import logger
logger.remove()
pats=[re.compile(p) for p in sys.argv[1:]]
for f in sorted(glob.glob('base/classes*.dex')):
    d=DEX(open(f,'rb').read())
    cls=[c for c in d.get_classes() if any(p.fullmatch(c.get_name()) for p in pats)]
    if not cls: continue
    dx=Analysis(d); d.set_decompiler(DecompilerDAD(d,dx)); dx.create_xref()
    for c in cls:
        n=c.get_name(); p=os.path.join('src',n[1:-1]+'.java'); os.makedirs(os.path.dirname(p),exist_ok=True)
        try: s=c.get_source()
        except Exception as e: s='// fail %s'%e
        open(p,'w').write(s); print(n)

import os,sys,glob
from androguard.core.dex import DEX
from androguard.core.analysis.analysis import Analysis
from androguard.decompiler.decompiler import DecompilerDAD
from loguru import logger
logger.remove()
names=set(sys.argv[1:])
for f in sorted(glob.glob('base/classes*.dex')):
    d=DEX(open(f,'rb').read())
    cls=[c for c in d.get_classes() if c.get_name() in names]
    if not cls: continue
    dx=Analysis(d); d.set_decompiler(DecompilerDAD(d,dx)); dx.create_xref()
    for c in cls:
        n=c.get_name(); p=os.path.join('src',n[1:-1]+'.java')
        try: s=c.get_source()
        except Exception as e: s='// fail %s'%e
        open(p,'w').write(s); print(n)

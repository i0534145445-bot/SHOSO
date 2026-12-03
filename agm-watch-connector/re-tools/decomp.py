import os,sys
from androguard.core.dex import DEX
from androguard.core.analysis.analysis import Analysis
from androguard.decompiler.decompiler import DecompilerDAD
import glob, logging
from loguru import logger
logger.remove()
prefixes=tuple(sys.argv[1:])
out='src'
for f in sorted(glob.glob('base/classes*.dex')):
    d=DEX(open(f,'rb').read())
    dx=Analysis(d)
    d.set_decompiler(DecompilerDAD(d,dx))
    dx.create_xref()
    for c in d.get_classes():
        n=c.get_name()
        if not n.startswith(prefixes): continue
        p=os.path.join(out,n[1:-1]+'.java')
        os.makedirs(os.path.dirname(p),exist_ok=True)
        try: src=c.get_source()
        except Exception as e: src='// fail %s'%e
        open(p,'w').write(src)
    print(f,'done',flush=True)

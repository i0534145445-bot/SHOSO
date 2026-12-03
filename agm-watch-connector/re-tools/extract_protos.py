import re,glob,os,sys
from google.protobuf import descriptor_pb2
def jstr_decode(s):
    # decode java string literal escapes into str
    out=[];i=0
    while i<len(s):
        c=s[i]
        if c=='\\':
            n=s[i+1]
            if n=='u': out.append(chr(int(s[i+2:i+6],16))); i+=6; continue
            m={'n':'\n','t':'\t','r':'\r','b':'\b','f':'\f','\\':'\\','"':'"',"'":"'",'0':'\0'}
            out.append(m[n]); i+=2; continue
        out.append(c); i+=1
    return ''.join(out)
res={}
for f in glob.glob('src/com/zh/ble/*/protobuf/*Protos.java'):
    t=open(f).read()
    m=re.search(r'internalBuildGeneratedFileFrom\(new String\[\] \{(.*?)\}\),',t,re.S)
    if not m: print('no',f); continue
    parts=re.findall(r'"((?:[^"\\]|\\.)*)"',m.group(1))
    data=''.join(jstr_decode(p) for p in parts).encode('latin-1')
    fd=descriptor_pb2.FileDescriptorProto(); fd.ParseFromString(data)
    res[f]=fd
    print(f, fd.name, fd.package, len(fd.message_type))
import pickle; pickle.dump({k:v.SerializeToString() for k,v in res.items()},open('fds.pkl','wb'))

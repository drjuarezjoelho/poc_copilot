import urllib.request
import os

os.makedirs('api_gw/public/dicom', exist_ok=True)
url = 'https://raw.githubusercontent.com/cornerstonejs/cornerstoneWADOImageLoader/master/testImages/CT2_J2KR'
urllib.request.urlretrieve(url, 'api_gw/public/dicom/study1_image1.dcm')
print("Downloaded DICOM file successfully.")
